// Concurrent image replacement (M3b), against the LOCAL stack only. Real sellers, real Storage API and PostgREST.
// Mirrors the app's sequence (upload new, compare-and-set image_path, delete the loser's or the old file).
//   node supabase/tests/concurrency/image-race.mjs        (also run by `npm run db:test:storage`)
//
// Needs migration 604 applied to the stack's database: new objects live under `<store-id>/products/<product-id>/`
// and both sellers need an active membership. It creates its own Store, users, product and objects, and removes
// only those. UNLIKE the other concurrency scripts it cannot use a throwaway database: Auth and Storage belong to
// the one local stack, so it writes to whatever database that stack serves. Run it only when that is acceptable.
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";
import { assertLocalUrl } from "../lib/local-guard.mjs";

const env = Object.fromEntries(
  execSync("npx --no-install supabase status -o env", {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  })
    .split(/\r?\n/)
    .map((l) => l.match(/^([A-Z0-9_]+)="?(.*?)"?$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);
assertLocalUrl(env.API_URL, "API URL");

const run = randomUUID().slice(0, 8);
const BUCKET = "product-images";
const ROUNDS = 8;
const admin = createClient(env.API_URL, env.SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const db = new pg.Client({ connectionString: env.DB_URL });
const blob = () => new Blob([new Uint8Array(64)], { type: "image/webp" });
const exists = async (name) =>
  (await fetch(`${env.API_URL}/storage/v1/object/public/${BUCKET}/${name}`))
    .status === 200;
const userIds = [];
const productIds = [];
let storeId = null;

async function seller(tag) {
  const email = `race-${tag}-${run}@example.test`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: "Passw0rd!test",
    email_confirm: true,
  });
  assert.ifError(error);
  userIds.push(data.user.id);
  await db.query(
    "insert into public.store_members (store_id, user_id, role) values ($1, $2, 'seller')",
    [storeId, data.user.id],
  );
  const c = createClient(env.API_URL, env.ANON_KEY, {
    auth: { persistSession: false },
  });
  assert.ifError(
    (await c.auth.signInWithPassword({ email, password: "Passw0rd!test" }))
      .error,
  );
  return c;
}

// one seller's replace: returns { won, path }
async function replace(client, productId, expected) {
  const path = `${storeId}/products/${productId}/${randomUUID()}.webp`;
  const up = await client.storage
    .from(BUCKET)
    .upload(path, blob(), { contentType: "image/webp" });
  assert.ifError(up.error);
  const q = client
    .from("products")
    .update({ image_path: path })
    .eq("id", productId)
    .eq("store_id", storeId);
  const { data, error } = await (
    expected === null ? q.is("image_path", null) : q.eq("image_path", expected)
  ).select("id");
  assert.ifError(error);
  if (data.length === 0) {
    await client.storage.from(BUCKET).remove([path]); // loser drops its own new file
    return { won: false, path };
  }
  if (expected) await client.storage.from(BUCKET).remove([expected]); // winner drops the old one
  return { won: true, path };
}

let failures = 0;
try {
  await db.connect();
  storeId = randomUUID();
  await db.query("insert into public.stores (id, name) values ($1, $2)", [storeId, `race-${run}`]);
  const a = await seller("a");
  const b = await seller("b");
  for (let round = 1; round <= ROUNDS; round++) {
    const p = await db.query(
      "insert into public.products (store_id, name) values ($1, $2) returning id",
      [storeId, `race-${run}-${round}`],
    );
    const productId = p.rows[0].id;
    productIds.push(productId);
    // starting image A
    const first = await replace(a, productId, null);
    assert.ok(first.won);
    const [r1, r2] = await Promise.all([
      replace(a, productId, first.path),
      replace(b, productId, first.path),
    ]);
    const winners = [r1, r2].filter((r) => r.won);
    const losers = [r1, r2].filter((r) => !r.won);
    try {
      assert.equal(winners.length, 1, "exactly one replace wins");
      assert.equal(losers.length, 1, "exactly one replace loses");
      const row = (
        await db.query("select image_path from public.products where id = $1", [
          productId,
        ])
      ).rows[0];
      assert.equal(
        row.image_path,
        winners[0].path,
        "the row references the winner's file",
      );
      assert.ok(
        await exists(winners[0].path),
        "the referenced file still exists",
      );
      assert.ok(
        !(await exists(losers[0].path)),
        "the loser's new file was removed",
      );
      assert.ok(!(await exists(first.path)), "the replaced file was removed");
      console.log(`ok   round ${round}`);
    } catch (e) {
      failures++;
      console.log(`FAIL round ${round}: ${e.message}`);
    }
  }
} finally {
  try {
    for (const id of productIds) {
      await db.query(
        "update public.products set image_path = null where id = $1",
        [id],
      );
      const l = await admin.storage.from(BUCKET).list(`${storeId}/products/${id}`);
      await admin.storage
        .from(BUCKET)
        .remove((l.data ?? []).map((o) => `${storeId}/products/${id}/${o.name}`));
      await db.query("delete from public.products where id = $1", [id]);
    }
    for (const id of userIds) {
      // 610: disposable-DB cleanup skips the keep_last_owner guard for this delete only
      await db.query("set session_replication_role = replica");
      await db.query("delete from public.store_members where user_id = $1", [id]);
      await db.query("set session_replication_role = origin");
      await db.query("delete from public.profiles where id = $1", [id]);
      await admin.auth.admin.deleteUser(id);
    }
    if (storeId) await db.query("delete from public.stores where id = $1", [storeId]);
  } catch (e) {
    console.log(`cleanup warning: ${e.message}`);
  }
  await db.end();
}
console.log(
  `\n${ROUNDS - failures}/${ROUNDS} image replacement race rounds passed`,
);
process.exit(failures ? 1 : 0);
