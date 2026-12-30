// Storage API tests for the product-images bucket (M3b), against the LOCAL stack only.
// Limits (size, MIME) are enforced by the Storage API, so they are tested through it, not through SQL.
//   npm run db:test:storage
//
// Needs migration 604 applied to the database the local stack serves. Everything is Store-scoped: it creates its own
// Stores, users and memberships (never Comic Square) and removes only what it created. New objects live under
// `<store-id>/products|variants/<id>/<uuid>.webp` and `<store-id>/promptpay/<uuid>.webp`; the unprefixed forms must be refused.
// It talks to the real Storage API, so it writes to the stack's database and Storage: it cannot use a throwaway
// database. Run it only when that is acceptable (see docs/OPERATIONS.md).
import assert from "node:assert/strict";
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";
import { assertLocalUrl } from "../lib/local-guard.mjs";

// Local credentials come from the CLI at run time (never stored, never printed).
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
const PASSWORD = "Passw0rd!test";
const BUCKET = "product-images";
const admin = createClient(env.API_URL, env.SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});
const db = new pg.Client({ connectionString: env.DB_URL });
const newClient = () =>
  createClient(env.API_URL, env.ANON_KEY, { auth: { persistSession: false } });

// 12-byte stand-in; the bucket checks size and the declared MIME type, not pixels.
const webp = (size = 64) => {
  const b = new Uint8Array(size);
  b.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  return b;
};
const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push([name, true]);
    console.log(`ok   ${name}`);
  } catch (e) {
    results.push([name, false]);
    console.log(`FAIL ${name}\n     ${e.message}`);
  }
}

const userIds = [];
async function makeSeller(tag, role = "seller", store = () => S) {
  const email = `img-${tag}-${run}@example.test`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
  });
  assert.ifError(error);
  userIds.push(data.user.id);
  if (store() !== null)
    await db.query(
      "insert into public.store_members (store_id, user_id, role) values ($1, $2, $3)",
      [store(), data.user.id, role],
    );
  const c = newClient();
  const { error: e2 } = await c.auth.signInWithPassword({
    email,
    password: PASSWORD,
  });
  assert.ifError(e2);
  return { id: data.user.id, client: c };
}

let productId, variantId;
let S = null; // this run's Store
let S2 = null; // a second Store, to prove the first is not reachable from it
const extra = []; // [bucket, name] created with the service key, removed in finally
const objName = (kind, id) => `${S}/${kind}/${id}/${randomUUID()}.webp`;
const publicUrl = (name) =>
  `${env.API_URL}/storage/v1/object/public/${BUCKET}/${name}`;
const exists = async (name) => (await fetch(publicUrl(name))).status === 200;

try {
  await db.connect();
  S = randomUUID();
  S2 = randomUUID();
  await db.query("insert into public.stores (id, name) values ($1, $2), ($3, $4)", [S, `img-${run}`, S2, `img2-${run}`]);
  const p = await db.query(
    "insert into public.products (store_id, name) values ($1, $2) returning id",
    [S, `img-${run}`],
  );
  productId = p.rows[0].id;
  const v = await db.query(
    "insert into public.product_variants (store_id, product_id, name, sku, price_satang, stock) values ($1, $2, 'v', $3, 100, 0) returning id",
    [S, productId, `IMG-${run}`.toUpperCase()],
  );
  variantId = v.rows[0].id;

  const seller = await makeSeller("a");
  const sellerB = await makeSeller("b");
  const anon = newClient();
  const bucket = (c) => c.storage.from(BUCKET);

  const first = objName("products", productId);
  const unref = objName("products", productId);
  const variantObj = objName("variants", variantId);

  await test("seller uploads a valid image to a product folder", async () => {
    const { error } = await bucket(seller.client).upload(first, webp(), {
      contentType: "image/webp",
    });
    assert.ifError(error);
  });
  await test("seller uploads to a variant folder", async () => {
    const { error } = await bucket(seller.client).upload(variantObj, webp(), {
      contentType: "image/webp",
    });
    assert.ifError(error);
  });
  await test("public GET works without a session", async () => {
    const r = await fetch(publicUrl(first));
    assert.equal(r.status, 200);
    assert.equal((await r.arrayBuffer()).byteLength, 64);
  });
  await test("a file over 1 MiB is rejected", async () => {
    const { error } = await bucket(seller.client).upload(
      objName("products", productId),
      webp(2 * 1024 * 1024),
      { contentType: "image/webp" },
    );
    assert.ok(error, "expected an error");
  });
  await test("a gif is rejected (MIME not allowed)", async () => {
    const { error } = await bucket(seller.client).upload(
      objName("products", productId),
      webp(),
      { contentType: "image/gif" },
    );
    assert.ok(error, "expected an error");
  });
  await test("png is rejected too (only webp and jpeg)", async () => {
    const { error } = await bucket(seller.client).upload(
      objName("products", productId),
      webp(),
      { contentType: "image/png" },
    );
    assert.ok(error, "expected an error");
  });
  await test("upload for a product that does not exist is rejected", async () => {
    const { error } = await bucket(seller.client).upload(
      objName("products", randomUUID()),
      webp(),
      { contentType: "image/webp" },
    );
    assert.ok(error, "expected an error");
  });
  await test("upload outside the folder scheme is rejected", async () => {
    const { error } = await bucket(seller.client).upload(
      `loose-${run}.webp`,
      webp(),
      { contentType: "image/webp" },
    );
    assert.ok(error, "expected an error");
  });
  await test("anonymous upload is rejected", async () => {
    const { error } = await bucket(anon).upload(
      objName("products", productId),
      webp(),
      { contentType: "image/webp" },
    );
    assert.ok(error, "expected an error");
  });
  await test("anonymous list returns nothing", async () => {
    const { data } = await bucket(anon).list(`${S}/products/${productId}`);
    assert.deepEqual(data ?? [], []);
  });
  await test("seller can list the folder", async () => {
    const { data, error } = await bucket(seller.client).list(
      `${S}/products/${productId}`,
    );
    assert.ifError(error);
    assert.ok((data ?? []).some((o) => first.endsWith(o.name)));
  });
  await test("overwrite (upsert) of an existing object is rejected", async () => {
    const { error } = await bucket(seller.client).upload(first, webp(80), {
      contentType: "image/webp",
      upsert: true,
    });
    assert.ok(error, "expected an error");
    const r = await fetch(publicUrl(first));
    assert.equal((await r.arrayBuffer()).byteLength, 64, "content unchanged");
  });

  await test("a referenced object cannot be deleted; unreferenced can", async () => {
    const up = await bucket(seller.client).upload(unref, webp(), {
      contentType: "image/webp",
    });
    assert.ifError(up.error);
    const { error } = await seller.client
      .from("products")
      .update({ image_path: first })
      .eq("id", productId);
    assert.ifError(error);

    await bucket(seller.client).remove([first]);
    assert.ok(await exists(first), "referenced product image must survive");
    await seller.client
      .from("product_variants")
      .update({ image_path: variantObj })
      .eq("id", variantId);
    await bucket(sellerB.client).remove([variantObj]);
    assert.ok(
      await exists(variantObj),
      "referenced variant image must survive",
    );

    await bucket(seller.client).remove([unref]);
    assert.ok(!(await exists(unref)), "unreferenced object is removed");
  });
  await test("anonymous delete removes nothing", async () => {
    await bucket(anon).remove([first]);
    assert.ok(await exists(first));
  });
  await test("clearing the product image leaves the variant image alone", async () => {
    const { error } = await seller.client
      .from("products")
      .update({ image_path: null })
      .eq("id", productId);
    assert.ifError(error);
    const { data } = await seller.client
      .from("product_variants")
      .select("image_path")
      .eq("id", variantId)
      .single();
    assert.equal(data?.image_path, variantObj);
    assert.ok(await exists(variantObj));
  });
  await test("an unreferenced file can then be deleted (old product image)", async () => {
    await bucket(seller.client).remove([first]);
    assert.ok(!(await exists(first)));
  });
  await test("a seller cannot upload to store-assets", async () => {
    const { error } = await seller.client.storage
      .from("store-assets")
      .upload(`qr-${run}.webp`, webp(), { contentType: "image/webp" });
    assert.ok(error, "expected an error");
  });
  await test("store-assets stays private (anonymous GET is not served)", async () => {
    const r = await fetch(
      `${env.API_URL}/storage/v1/object/public/store-assets/anything.webp`,
    );
    assert.ok(r.status === 400 || r.status === 404, `status ${r.status}`);
  });

  // ===================== closeout negative controls (M3b closeout) =====================
  // Real Storage API, real JWTs. Fixtures that sellers could never create are made with the local service key.
  const inactive = await makeSeller("inactive"); // signed in BEFORE deactivation: the JWT stays valid (R9)
  await db.query("update public.profiles set is_active = false where id = $1", [
    inactive.id,
  ]);
  // Authorization is Store membership: the owner is an Owner MEMBER of this Store (profiles.role grants nothing).
  const owner = await makeSeller("owner", "owner");
  // a member of ANOTHER Store only: must not reach this Store's paths
  const outsider = await makeSeller("outsider", "owner", () => S2);

  const adminHas = async (b, name) =>
    !(await admin.storage.from(b).download(name)).error;

  const asAdmin = async (b, name) => {
    const { error } = await admin.storage
      .from(b)
      .upload(name, webp(), { contentType: "image/webp" });
    assert.ifError(error);
    extra.push([b, name]);
  };
  const u1 = objName("products", productId); // valid path, unreferenced
  const loose = `loose-invalid-${run}.webp`; // invalid path inside product-images
  const qrName = `${randomUUID()}.webp`;
  const qr = `${S}/promptpay/${qrName}`; // store-assets object (Store-prefixed)
  await asAdmin(BUCKET, u1);
  await asAdmin(BUCKET, loose);
  await asAdmin("store-assets", qr);

  await test("CROSS-STORE: a member of another Store cannot upload into this Store's product folder", async () => {
    const n = objName("products", productId);
    const { error } = await bucket(outsider.client).upload(n, webp(), { contentType: "image/webp" });
    assert.ok(error, "expected an error");
    assert.ok(!(await adminHas(BUCKET, n)));
  });
  await test("CROSS-STORE: a seller cannot upload under another Store's prefix, even for their own product", async () => {
    const n = `${S2}/products/${productId}/${randomUUID()}.webp`;
    const { error } = await bucket(seller.client).upload(n, webp(), { contentType: "image/webp" });
    assert.ok(error, "expected an error");
    assert.ok(!(await adminHas(BUCKET, n)));
  });
  await test("CROSS-STORE: the old unprefixed path is no longer accepted for new objects", async () => {
    const n = `products/${productId}/${randomUUID()}.webp`;
    const { error } = await bucket(seller.client).upload(n, webp(), { contentType: "image/webp" });
    assert.ok(error, "expected an error");
    assert.ok(!(await adminHas(BUCKET, n)));
  });
  await test("CROSS-STORE: another Store's owner cannot upload a QR into this Store", async () => {
    const n = `${S}/promptpay/${randomUUID()}.webp`;
    const { error } = await outsider.client.storage.from("store-assets").upload(n, webp(), { contentType: "image/webp" });
    assert.ok(error, "expected an error");
    assert.ok(!(await adminHas("store-assets", n)));
  });

  // ---- INSERT ----
  await test("INSERT: inactive seller (valid JWT) cannot upload", async () => {
    const n = objName("products", productId);
    const { error } = await bucket(inactive.client).upload(n, webp(), {
      contentType: "image/webp",
    });
    assert.ok(error, "expected an error");
    assert.ok(!(await adminHas(BUCKET, n)), "object must not exist");
  });
  await test("INSERT: a variant id under products/ and a product id under variants/ are rejected", async () => {
    for (const n of [
      objName("products", variantId),
      objName("variants", productId),
    ]) {
      const { error } = await bucket(seller.client).upload(n, webp(), {
        contentType: "image/webp",
      });
      assert.ok(error, `expected an error for ${n}`);
      assert.ok(!(await adminHas(BUCKET, n)));
    }
  });
  await test("INSERT: bad extensions and malformed names are rejected", async () => {
    const id = randomUUID();
    const bad = [
      `${S}/products/${productId}/${id}.png`,
      `${S}/products/${productId}/${id}.gif`,
      `${S}/products/${productId}/${id}.jpeg`,
      `${S}/products/${productId}/${id}.WEBP`,
      `${S}/products/${productId}/${id}`,
      `${S}/products/${productId}/${id}.webp.exe`,
      `${S}/products/${productId}/${id}.webp.txt`,
      `${S}/products/${productId}/not-a-uuid.webp`,
      `${S}/products/${productId}/../${id}.webp`,
      `${S}/products/${String(productId).toUpperCase()}/${id}.webp`,
      `${S}/products/${productId}/sub/${id}.webp`,
      `${S}/other/${productId}/${id}.webp`,
    ];
    for (const n of bad) {
      const { error } = await bucket(seller.client).upload(n, webp(), {
        contentType: "image/webp",
      });
      assert.ok(error, `expected an error for ${n}`);
    }
  });
  await test("INSERT: a double slash is normalised by the Storage API; only the valid name is stored", async () => {
    const id = randomUUID();
    const valid = `${S}/products/${productId}/${id}.webp`;
    const { error } = await bucket(seller.client).upload(
      `${S}/products/${productId}//${id}.webp`,
      webp(),
      { contentType: "image/webp" },
    );
    assert.ifError(error);
    const { rows } = await db.query(
      "select name from storage.objects where bucket_id = $1 and name like '%' || $2 || '%'",
      [BUCKET, id],
    );
    assert.deepEqual(
      rows.map((r) => r.name),
      [valid],
      "stored under the single-slash name, which satisfies the path rule",
    );
    await bucket(seller.client).remove([valid]);
  });
  await test("INSERT: other buckets (store-assets, nonexistent) are rejected", async () => {
    const n = objName("products", productId);
    for (const b of ["store-assets", `no-such-bucket-${run}`]) {
      const { error } = await seller.client.storage
        .from(b)
        .upload(n, webp(), { contentType: "image/webp" });
      assert.ok(error, `expected an error for bucket ${b}`);
    }
  });
  await test("INSERT: another seller cannot overwrite an existing object (upsert)", async () => {
    const n = objName("products", productId);
    assert.ifError(
      (
        await bucket(seller.client).upload(n, webp(64), {
          contentType: "image/webp",
        })
      ).error,
    );
    const { error } = await bucket(sellerB.client).upload(n, webp(90), {
      contentType: "image/webp",
      upsert: true,
    });
    assert.ok(error, "expected an error");
    assert.equal(
      (await (await fetch(publicUrl(n))).arrayBuffer()).byteLength,
      64,
      "content unchanged",
    );
    await bucket(seller.client).remove([n]);
  });
  await test("INSERT: an upload without upsert onto an existing name fails", async () => {
    const n = objName("products", productId);
    assert.ifError(
      (
        await bucket(seller.client).upload(n, webp(64), {
          contentType: "image/webp",
        })
      ).error,
    );
    const { error } = await bucket(seller.client).upload(n, webp(65), {
      contentType: "image/webp",
    });
    assert.ok(error, "expected a duplicate error");
    await bucket(seller.client).remove([n]);
  });

  // ---- UPDATE-like operations: move and copy ----
  await test("UPDATE: move of a REFERENCED object is rejected and the object stays", async () => {
    const r = objName("variants", variantId);
    assert.ifError(
      (
        await bucket(seller.client).upload(r, webp(), {
          contentType: "image/webp",
        })
      ).error,
    );
    assert.ifError(
      (
        await seller.client
          .from("product_variants")
          .update({ image_path: r })
          .eq("id", variantId)
      ).error,
    );
    const dest = objName("variants", variantId);
    const { error } = await bucket(seller.client).move(r, dest);
    assert.ok(error, "expected an error");
    assert.ok(await adminHas(BUCKET, r), "source stays");
    assert.ok(!(await adminHas(BUCKET, dest)), "destination was not created");
    await db.query(
      "update public.product_variants set image_path = null where id = $1",
      [variantId],
    );
    await bucket(seller.client).remove([r]);
  });
  await test("UPDATE: move of an unreferenced object is rejected too (objects are immutable)", async () => {
    const dest = objName("products", productId);
    const { error } = await bucket(seller.client).move(u1, dest);
    assert.ok(error, "expected an error");
    assert.ok(await adminHas(BUCKET, u1));
  });
  await test("INSERT via copy: destination rules apply (other bucket, bad path rejected)", async () => {
    for (const [dest, destBucket] of [
      [objName("products", productId), "store-assets"],
      [`copy-${run}.webp`, undefined],
    ]) {
      const { error } = await bucket(seller.client).copy(
        u1,
        dest,
        destBucket ? { destinationBucket: destBucket } : undefined,
      );
      assert.ok(
        error,
        `expected an error copying to ${destBucket ?? BUCKET}/${dest}`,
      );
    }
  });

  // ---- DELETE (every denial uses an object that is NOT referenced, so only role/path/bucket rules can deny) ----
  await test("DELETE: inactive seller (valid JWT) cannot delete an unreferenced object", async () => {
    await bucket(inactive.client).remove([u1]);
    assert.ok(await adminHas(BUCKET, u1));
  });
  await test("DELETE: anonymous cannot delete an unreferenced object", async () => {
    await bucket(anon).remove([u1]);
    assert.ok(await adminHas(BUCKET, u1));
  });
  await test("DELETE: seller cannot delete an invalid-path object or a store-assets object", async () => {
    await bucket(seller.client).remove([loose]);
    assert.ok(await adminHas(BUCKET, loose), "invalid-path object stays");
    await seller.client.storage.from("store-assets").remove([qr]);
    assert.ok(
      await adminHas("store-assets", qr),
      "store-assets object stays (seller is not the owner)",
    );
    await seller.client.storage.from("store-assets").remove([u1]); // right name, wrong bucket
    assert.ok(
      await adminHas(BUCKET, u1),
      "same name in the other bucket is not touched",
    );
  });
  await test("DELETE: a mixed batch removes only the unreferenced objects", async () => {
    const ref = objName("products", productId);
    const free = objName("products", productId);
    for (const n of [ref, free])
      assert.ifError(
        (
          await bucket(seller.client).upload(n, webp(), {
            contentType: "image/webp",
          })
        ).error,
      );
    assert.ifError(
      (
        await seller.client
          .from("products")
          .update({ image_path: ref })
          .eq("id", productId)
      ).error,
    );
    await bucket(seller.client).remove([ref, free]);
    assert.ok(await adminHas(BUCKET, ref), "referenced object stays");
    assert.ok(!(await adminHas(BUCKET, free)), "unreferenced object goes");
    await db.query(
      "update public.products set image_path = null where id = $1",
      [productId],
    );
    await bucket(seller.client).remove([ref]);
    assert.ok(!(await adminHas(BUCKET, ref)), "once unreferenced it can go");
  });
  await test("DELETE: positive control, active seller removes the unreferenced valid object", async () => {
    await bucket(seller.client).remove([u1]);
    assert.ok(!(await adminHas(BUCKET, u1)));
  });

  // ---- SELECT / public read ----
  await test("SELECT: anonymous cannot list (root, product and variant folders, search)", async () => {
    for (const prefix of [
      "",
      `${S}/products`,
      `${S}/variants`,
      `${S}/products/${productId}`,
      `${S}/variants/${variantId}`,
    ]) {
      const { data } = await bucket(anon).list(prefix);
      assert.deepEqual(data ?? [], [], `prefix '${prefix}'`);
    }
    const { data } = await bucket(anon).list("", { search: "a" });
    assert.deepEqual(data ?? [], []);
  });
  await test("SELECT: inactive seller (valid JWT) cannot list", async () => {
    const { data } = await bucket(inactive.client).list(
      `${S}/variants/${variantId}`,
    );
    assert.deepEqual(data ?? [], []);
  });
  await test("SELECT: a public bucket serves a known name on the authenticated route too; anonymous cannot mint signed URLs", async () => {
    // Expected for a public bucket (same data as /public/). The private bucket must stay closed on every route.
    const n = objName("products", productId);
    assert.ifError(
      (
        await bucket(seller.client).upload(n, webp(), {
          contentType: "image/webp",
        })
      ).error,
    );
    const h = { apikey: env.ANON_KEY };
    const viaAuth = await fetch(
      `${env.API_URL}/storage/v1/object/authenticated/${BUCKET}/${n}`,
      { headers: h },
    );
    assert.equal(
      viaAuth.status,
      200,
      "public bucket: known name is readable (documented)",
    );
    const { error } = await bucket(anon).createSignedUrl(n, 60);
    assert.ok(error, "anonymous cannot mint a signed URL");
    await bucket(seller.client).remove([n]);
  });
  await test("SELECT: a missing public object is a 4xx, not a 200", async () => {
    const r = await fetch(publicUrl(objName("products", productId)));
    assert.ok(r.status === 400 || r.status === 404, `status ${r.status}`);
  });
  await test("SELECT: bytes that are not an image are served with the declared image type only (informational)", async () => {
    const n = objName("products", productId);
    const html = new TextEncoder().encode(
      "<html><script>alert(1)</script></html>",
    );
    assert.ifError(
      (
        await bucket(seller.client).upload(n, html, {
          contentType: "image/webp",
        })
      ).error,
    );
    const r = await fetch(publicUrl(n));
    const ct = r.headers.get("content-type");
    console.log(
      `     (served as content-type=${ct}; x-content-type-options=${r.headers.get("x-content-type-options")}; content-disposition=${r.headers.get("content-disposition")})`,
    );
    assert.equal(ct, "image/webp", "must not be served as text/html");
    await bucket(seller.client).remove([n]);
  });

  // ---- store-assets regression ----
  await test("store-assets: anonymous cannot list or fetch; active seller can read; inactive cannot", async () => {
    const anonList = await anon.storage.from("store-assets").list();
    assert.deepEqual(anonList.data ?? [], []);
    const pub = await fetch(
      `${env.API_URL}/storage/v1/object/public/store-assets/${qr}`,
    );
    assert.ok(
      pub.status === 400 || pub.status === 404,
      `public status ${pub.status}`,
    );
    const viaAuth = await fetch(
      `${env.API_URL}/storage/v1/object/authenticated/store-assets/${qr}`,
      { headers: { apikey: env.ANON_KEY } },
    );
    assert.ok(
      viaAuth.status === 400 || viaAuth.status === 404,
      `authenticated route status ${viaAuth.status}`,
    );
    const sellerList = await seller.client.storage.from("store-assets").list(`${S}/promptpay`);
    assert.ok(
      (sellerList.data ?? []).some((o) => o.name === qrName),
      "a member of the Store sees its QR",
    );
    const outList = await outsider.client.storage.from("store-assets").list(`${S}/promptpay`);
    assert.deepEqual(outList.data ?? [], [], "a member of another Store sees nothing");
    const inactList = await inactive.client.storage.from("store-assets").list(`${S}/promptpay`);
    assert.deepEqual(inactList.data ?? [], []);
  });
  await test("store-assets: owner can upload and delete; seller cannot upload (M2 behaviour unchanged)", async () => {
    // M5/M6: the owner may only write <store-id>/promptpay/<uuid>.webp|jpg
    const n = `${S}/promptpay/${crypto.randomUUID()}.webp`;
    assert.ifError(
      (
        await owner.client.storage
          .from("store-assets")
          .upload(n, webp(), { contentType: "image/webp" })
      ).error,
    );
    extra.push(["store-assets", n]);
    assert.ok(
      (
        await seller.client.storage
          .from("store-assets")
          .upload(`${S}/promptpay/${crypto.randomUUID()}.webp`, webp(), { contentType: "image/webp" })
      ).error,
    );
    await seller.client.storage.from("store-assets").remove([n]);
    assert.ok(await adminHas("store-assets", n), "seller cannot delete it");
    await owner.client.storage.from("store-assets").remove([n]);
    assert.ok(!(await adminHas("store-assets", n)), "owner can");
  });
  await test("store-assets: owner is NOT given extra reach into product-images paths it does not satisfy", async () => {
    const { error } = await owner.client.storage
      .from(BUCKET)
      .upload(`owner-loose-${run}.webp`, webp(), { contentType: "image/webp" });
    assert.ok(error, "path rules apply to everyone");
  });
} finally {
  // Remove what this run created.
  try {
    for (const [b, n] of extra) await admin.storage.from(b).remove([n]);
  } catch {
    /* handled by the generic warning below */
  }
  // Remove what this run created. Objects are deleted through the Storage API (plain SQL deletes are blocked).
  try {
    await db.query(
      "update public.product_variants set image_path = null where product_id = $1",
      [productId],
    );
    await db.query(
      "update public.products set image_path = null where id = $1",
      [productId],
    );
    const { data } = await admin.storage
      .from(BUCKET)
      .list(`${S}/variants/${variantId}`);
    await admin.storage
      .from(BUCKET)
      .remove((data ?? []).map((o) => `${S}/variants/${variantId}/${o.name}`));
    const p = await admin.storage.from(BUCKET).list(`${S}/products/${productId}`);
    await admin.storage
      .from(BUCKET)
      .remove((p.data ?? []).map((o) => `${S}/products/${productId}/${o.name}`));
    await db.query(
      "delete from public.product_variants where product_id = $1",
      [productId],
    );
    await db.query("delete from public.products where id = $1", [productId]);
    await db.query("delete from public.store_members where store_id = any($1)", [[S, S2]]);
    for (const id of userIds) {
      await db.query("delete from public.store_members where user_id = $1", [id]);
      await db.query("delete from public.profiles where id = $1", [id]);
      await admin.auth.admin.deleteUser(id);
    }
    await db.query("delete from public.stores where id = any($1)", [[S, S2]]);
  } catch (e) {
    console.log(`cleanup warning: ${e.message}`);
  }
  await db.end();
}

const failed = results.filter(([, ok]) => !ok).length;
console.log(
  `\n${results.length - failed}/${results.length} product-images storage tests passed`,
);
process.exit(failed ? 1 : 0);
