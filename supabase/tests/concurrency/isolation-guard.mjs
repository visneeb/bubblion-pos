// Isolation-level guard (M6C-9): the attempt lock + conflict checks are correct under READ COMMITTED only (each query inside a
// volatile function takes a fresh snapshot, so after waiting for the key lock it sees the winner's commit). Under REPEATABLE READ /
// SERIALIZABLE the snapshot is fixed at the first query, so every entry point must refuse BEFORE writing anything.
// Real connections, DISPOSABLE local database only (explicit DB_URL, same guard as the other scripts). Needs migration 609.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cleanupRun, createMember, createStore, openDisposableDb } from "../lib/db-fixture.mjs";

const { connect, admin, dbName } = await openDisposableDb();
console.log(`target: disposable database ${dbName}`);
const one = async (sql, p) => (await admin.query(sql, p)).rows[0];
const cart = (v) => JSON.stringify([{ variant_id: v, quantity: 1 }]);
const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push(true);
    console.log(`PASS  ${name}`);
  } catch (e) {
    results.push(false);
    console.log(`FAIL  ${name}\n      ${e.message}`);
  }
}

let S, uid, v;
const c = await connect();
/** One transaction at `level`, as the seller (role + claims) unless asAdmin. Returns {ok} | {ok:false, code}. Always rolled back or committed. */
async function inTx(level, fn, { asAdmin = false, commit = false } = {}) {
  await c.query(`begin isolation level ${level}`);
  try {
    if (!asAdmin) {
      await c.query("set local role authenticated");
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: uid, role: "authenticated" })]);
    }
    await fn();
    await c.query(commit ? "commit" : "rollback");
    return { ok: true };
  } catch (e) {
    await c.query("rollback");
    return { ok: false, code: e.message };
  }
}
const stock = async () => (await one("select stock::int s from public.product_variants where id=$1", [v])).s;
const count = async (table, key) => (await one(`select count(*)::int n from public.${table} where client_request_id=$1`, [key])).n;

try {
  S = await createStore(admin, `ig-${randomUUID().slice(0, 8)}`);
  uid = await createMember(admin, { storeId: S, tag: "ig" });
  const p = randomUUID();
  v = randomUUID();
  await admin.query("insert into public.products (id, store_id, name) values ($1,$2,'p')", [p, S]);
  await admin.query(
    "insert into public.product_variants (id, store_id, product_id, name, sku, price_satang, stock) values ($1,$2,$3,'v',$4,100,5)",
    [v, S, p, `IG-${randomUUID().slice(0, 8)}`],
  );
  const K = randomUUID(); // registered under READ COMMITTED, used below
  const ok0 = await inTx("read committed", () => c.query("select public.begin_checkout_attempt($1,$2)", [S, K]), { commit: true });
  assert.ok(ok0.ok, JSON.stringify(ok0));

  for (const level of ["repeatable read", "serializable"]) {
    await test(`${level}: register / discard / checkout all refuse with ISOLATION_UNSUPPORTED and write nothing`, async () => {
      const K2 = randomUUID();
      const r1 = await inTx(level, () => c.query("select public.begin_checkout_attempt($1,$2)", [S, K2]));
      assert.deepEqual(r1, { ok: false, code: "ISOLATION_UNSUPPORTED" });
      assert.equal(await count("checkout_attempts", K2), 0);
      const r2 = await inTx(level, () => c.query("select public.discard_checkout_attempt($1,$2)", [S, K]));
      assert.deepEqual(r2, { ok: false, code: "ISOLATION_UNSUPPORTED" });
      assert.equal(await count("discarded_attempts", K), 0);
      const r3 = await inTx(level, () =>
        c.query("select public.checkout($1,$2,$3::jsonb,'promptpay_qr',null,100::bigint)", [S, K, cart(v)]),
      );
      assert.deepEqual(r3, { ok: false, code: "ISOLATION_UNSUPPORTED" });
      assert.equal(await count("orders", K), 0);
      assert.equal(await stock(), 5, "stock moved");
    });
    await test(`${level}: the triggers refuse a direct order / tombstone insert (no path around the guard)`, async () => {
      const r1 = await inTx(
        level,
        () =>
          c.query(
            "insert into public.orders (store_id, seller_id, client_request_id, payment_method, subtotal_satang, total_satang) values ($1,$2,$3,'promptpay_qr',100,100)",
            [S, uid, K],
          ),
        { asAdmin: true },
      );
      assert.deepEqual(r1, { ok: false, code: "ISOLATION_UNSUPPORTED" });
      const r2 = await inTx(
        level,
        () => c.query("insert into public.discarded_attempts (client_request_id, store_id, seller_id) values ($1,$2,$3)", [K, S, uid]),
        { asAdmin: true },
      );
      assert.deepEqual(r2, { ok: false, code: "ISOLATION_UNSUPPORTED" });
      assert.equal(await count("orders", K) + (await count("discarded_attempts", K)), 0);
    });
  }

  await test("read committed (the only supported level): register, checkout, replay and discard all work", async () => {
    const r = await inTx("read committed", async () => {
      const a = await c.query("select public.checkout($1,$2,$3::jsonb,'promptpay_qr',null,100::bigint) as r", [S, K, cart(v)]);
      assert.equal(a.rows[0].r.replayed, false);
    }, { commit: true });
    assert.ok(r.ok, JSON.stringify(r));
    assert.equal(await stock(), 4);
    const d = await inTx("read committed", async () => {
      const x = await c.query("select public.discard_checkout_attempt($1,$2) as r", [S, K]);
      assert.equal(x.rows[0].r.status, "completed");
    });
    assert.ok(d.ok, JSON.stringify(d));
    assert.equal(await count("discarded_attempts", K), 0);
  });
} finally {
  await c.end();
  if (S) {
    await admin.query("delete from public.stock_movements where store_id=$1", [S]);
    await cleanupRun(admin, { storeIds: [S], userIds: uid ? [uid] : [] });
  }
  await admin.end();
}
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} isolation guard tests passed`);
process.exit(failed ? 1 : 0);
