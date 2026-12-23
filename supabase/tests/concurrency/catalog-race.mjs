// Concurrency tests for the M3 catalog rules: real, independent PostgreSQL connections.
// Run against the LOCAL stack only:  npm run db:test:concurrency
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";

const URL =
  process.env.DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
if (!/@(127\.0\.0\.1|localhost):/.test(URL))
  throw new Error("Refusing to run against a non-local database");

const connect = async () => {
  const c = new pg.Client({ connectionString: URL });
  await c.connect();
  return c;
};
const run = randomUUID().slice(0, 8);
const NAME = `race-${run}`;
const sellers = Array.from({ length: 10 }, () => randomUUID());
let admin;
let seq = 0;

async function begin(client, uid) {
  await client.query("begin");
  await client.query("set local role authenticated");
  await client.query("select set_config('request.jwt.claims', $1, true)", [
    JSON.stringify({ sub: uid, role: "authenticated" }),
  ]);
}

/** One statement in its own transaction as `uid`. Resolves {ok} or {ok:false, code}. */
async function call(client, uid, sql, params = []) {
  await begin(client, uid);
  try {
    await client.query(sql, params);
    await client.query("commit");
    return { ok: true };
  } catch (e) {
    await client.query("rollback");
    return { ok: false, code: e.message, sqlstate: e.code };
  }
}
const one = async (sql, params) => (await admin.query(sql, params)).rows[0];

const SET_VARIANT = "select public.set_variant_active($1::uuid, $2::boolean)";
const SET_PRODUCT = "select public.set_product_active($1::uuid, $2::boolean)";
const CREATE = "select public.create_product($1::jsonb, $2::jsonb)";

/** An active product with `n` active variants (or inactive product with n active variants). */
async function newProduct(n, { productActive = true } = {}) {
  const p = await one(
    "insert into public.products (name) values ($1) returning id",
    [`${NAME}-${seq++}`],
  );
  const vs = [];
  for (let i = 0; i < n; i++) {
    const v = await one(
      "insert into public.product_variants (product_id, name, sku, price_satang, stock) values ($1, $2, $3, 100, 0) returning id",
      [p.id, `v${i}`, `RC-${run}-${seq++}`.toUpperCase()],
    );
    vs.push(v.id);
  }
  if (!productActive)
    await admin.query(
      "update public.products set is_active = false where id = $1",
      [p.id],
    );
  return { id: p.id, variants: vs };
}
const activeCount = async (productId) =>
  (
    await one(
      "select count(*)::int as n from public.product_variants where product_id = $1 and is_active",
      [productId],
    )
  ).n;

async function waitForLock(pattern) {
  let waiting = 0;
  for (let i = 0; i < 50 && !waiting; i++) {
    await new Promise((r) => setTimeout(r, 100));
    waiting = (
      await one(
        `select count(*)::int as n from pg_stat_activity
      where wait_event_type = 'Lock' and query like $1 and pid <> pg_backend_pid()`,
        [pattern],
      )
    ).n;
  }
  return waiting;
}

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push([name, true]);
    console.log(`PASS  ${name}`);
  } catch (e) {
    results.push([name, false]);
    console.log(`FAIL  ${name}\n      ${e.message}`);
  }
}

try {
  admin = await connect();
  for (const id of sellers)
    await admin.query("insert into auth.users (id, email) values ($1, $2)", [
      id,
      `catrace-${run}-${id}@t.test`,
    ]);
  const conns = await Promise.all(sellers.map(() => connect()));

  await test("two sessions deactivate two different variants of a 2-variant product (50 rounds): exactly one wins", async () => {
    for (let round = 0; round < 50; round++) {
      const p = await newProduct(2);
      const [a, b] = await Promise.all([
        call(conns[0], sellers[0], SET_VARIANT, [p.variants[0], false]),
        call(conns[1], sellers[1], SET_VARIANT, [p.variants[1], false]),
      ]);
      assert.equal(
        [a, b].filter((r) => r.ok).length,
        1,
        `round ${round}: ${JSON.stringify([a, b])}`,
      );
      assert.equal(
        [a, b].find((r) => !r.ok).code,
        "LAST_ACTIVE_VARIANT",
        `round ${round}`,
      );
      assert.equal(
        await activeCount(p.id),
        1,
        `round ${round}: one variant must stay active`,
      );
    }
  });

  await test("deterministic: B waits on the product lock until A commits, then is refused", async () => {
    const p = await newProduct(2);
    await begin(conns[0], sellers[0]);
    await conns[0].query(SET_VARIANT, [p.variants[0], false]); // A holds the product row lock, uncommitted

    let bSettled = false;
    const bPromise = call(conns[1], sellers[1], SET_VARIANT, [
      p.variants[1],
      false,
    ]).then((r) => ((bSettled = true), r));
    assert.ok(
      await waitForLock("%set_variant_active%"),
      "B never showed up waiting on a lock",
    );
    assert.equal(bSettled, false, "B finished while A still held the lock");

    await conns[0].query("commit");
    const b = await bPromise;
    assert.equal(b.ok, false);
    assert.equal(b.code, "LAST_ACTIVE_VARIANT");
    assert.equal(await activeCount(p.id), 1);
  });

  await test("activating a product races deactivating its only active variant (50 rounds): exactly one wins, invariant holds", async () => {
    for (let round = 0; round < 50; round++) {
      const p = await newProduct(1, { productActive: false });
      const [a, b] = await Promise.all([
        call(conns[0], sellers[0], SET_PRODUCT, [p.id, true]),
        call(conns[1], sellers[1], SET_VARIANT, [p.variants[0], false]),
      ]);
      assert.equal(
        [a, b].filter((r) => r.ok).length,
        1,
        `round ${round}: ${JSON.stringify([a, b])}`,
      );
      const loser = [a, b].find((r) => !r.ok).code;
      assert.ok(
        ["NO_ACTIVE_VARIANT", "LAST_ACTIVE_VARIANT"].includes(loser),
        `round ${round}: ${loser}`,
      );
      const s = await one(
        `select p.is_active, (select count(*)::int from public.product_variants v where v.product_id = p.id and v.is_active) as n
                           from public.products p where p.id = $1`,
        [p.id],
      );
      assert.ok(
        !s.is_active || s.n >= 1,
        `round ${round}: active product without an active variant`,
      );
    }
  });

  await test("SKUs that differ only by case, created at once (30 rounds): exactly one wins", async () => {
    for (let round = 0; round < 30; round++) {
      const sku = `Ab-${run}-${round}`;
      const mk = (s, i) => [
        JSON.stringify({ name: `${NAME}-sku-${round}-${i}` }),
        JSON.stringify([{ name: "v", sku: s, price_satang: 100 }]),
      ];
      const [a, b] = await Promise.all([
        call(conns[0], sellers[0], CREATE, mk(sku.toLowerCase(), 0)),
        call(conns[1], sellers[1], CREATE, mk(sku.toUpperCase(), 1)),
      ]);
      assert.equal(
        [a, b].filter((r) => r.ok).length,
        1,
        `round ${round}: ${JSON.stringify([a, b])}`,
      );
      assert.equal(
        [a, b].find((r) => !r.ok).code,
        "DUPLICATE_SKU",
        `round ${round}`,
      );
      const n = (
        await one(
          "select count(*)::int as n from public.product_variants where upper(sku) = upper($1)",
          [sku],
        )
      ).n;
      assert.equal(n, 1);
    }
  });

  await test("10 sessions remove 1 from stock 3: exactly 3 succeed, stock never negative", async () => {
    const p = await newProduct(1);
    await admin.query(
      "update public.product_variants set stock = 3 where id = $1",
      [p.variants[0]],
    );
    const rs = await Promise.all(
      conns.map((c, i) =>
        call(
          c,
          sellers[i],
          "select public.adjust_stock($1::uuid, 'remove', 1, 'race')",
          [p.variants[0]],
        ),
      ),
    );
    assert.equal(rs.filter((r) => r.ok).length, 3, JSON.stringify(rs));
    assert.equal(
      rs.filter((r) => !r.ok && r.code === "VALIDATION").length,
      7,
      JSON.stringify(rs),
    );
    const s = await one(
      `select (select stock from public.product_variants where id = $1)::int as stock,
      (select count(*)::int from public.stock_movements where variant_id = $1 and type = 'adjust_remove') as moves`,
      [p.variants[0]],
    );
    assert.deepEqual(s, { stock: 0, moves: 3 });
  });

  await test("deterministic: create_product waits for a category being deactivated, then is refused", async () => {
    const cat = await one(
      "insert into public.categories (name) values ($1) returning id",
      [`${NAME}-cat`],
    );
    await begin(conns[0], sellers[0]);
    await conns[0].query(
      "update public.categories set is_active = false where id = $1",
      [cat.id],
    ); // uncommitted

    let bSettled = false;
    const bPromise = call(conns[1], sellers[1], CREATE, [
      JSON.stringify({ name: `${NAME}-incat`, category_id: cat.id }),
      JSON.stringify([{ name: "v", sku: `CAT-${run}`, price_satang: 1 }]),
    ]).then((r) => ((bSettled = true), r));
    assert.ok(
      await waitForLock("%create_product%"),
      "create_product never showed up waiting on the category lock",
    );
    assert.equal(bSettled, false);

    await conns[0].query("commit");
    const b = await bPromise;
    assert.equal(b.ok, false);
    assert.equal(b.code, "CATEGORY_INACTIVE");
    const n = (
      await one(
        "select count(*)::int as n from public.products where name = $1",
        [`${NAME}-incat`],
      )
    ).n;
    assert.equal(n, 0);
  });

  await test("global invariants: no active product without an active variant, no negative stock, no idle transactions", async () => {
    const bad = await one(
      `select count(*)::int as n from public.products p where p.name like $1 and p.is_active
      and not exists (select 1 from public.product_variants v where v.product_id = p.id and v.is_active)`,
      [`${NAME}%`],
    );
    assert.equal(bad.n, 0);
    const neg = await one(
      "select count(*)::int as n from public.product_variants where stock < 0",
    );
    assert.equal(neg.n, 0);
    const idle = await one(
      "select count(*)::int as n from pg_stat_activity where state like 'idle in transaction%' and pid <> pg_backend_pid()",
    );
    assert.equal(idle.n, 0);
  });

  await Promise.all(conns.map((c) => c.end()));
} finally {
  if (admin) {
    // cleanup of this run's rows only (FKs are ON DELETE RESTRICT, so order matters)
    const ids = `(select id from public.product_variants where product_id in (select id from public.products where name like $1))`;
    await admin.query(
      `delete from public.stock_movements where variant_id in ${ids}`,
      [`${NAME}%`],
    );
    await admin.query(
      "delete from public.product_variants where product_id in (select id from public.products where name like $1)",
      [`${NAME}%`],
    );
    await admin.query("delete from public.products where name like $1", [
      `${NAME}%`,
    ]);
    await admin.query("delete from public.categories where name like $1", [
      `${NAME}%`,
    ]);
    await admin.query(
      "delete from public.stock_movements where performed_by = any($1)",
      [sellers],
    );
    await admin.query("delete from public.profiles where id = any($1)", [
      sellers,
    ]);
    await admin.query("delete from auth.users where id = any($1)", [sellers]);
    await admin.end();
  }
}

const failed = results.filter(([, ok]) => !ok).length;
console.log(
  `\n${results.length - failed}/${results.length} catalog concurrency tests passed`,
);
process.exit(failed ? 1 : 0);
