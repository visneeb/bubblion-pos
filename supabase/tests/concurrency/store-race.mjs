// Cross-Store concurrency tests: real, independent PostgreSQL connections (pgTAP is single-session).
// Needs migration 604. Runs only against a DISPOSABLE local database you name explicitly:
//   DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/m6c3_race node supabase/tests/concurrency/store-race.mjs
// Creates its own Stores A and B (never Comic Square) and removes only its own rows.
// Retry policy (test scripts only): 40001 / 40P01 are retried with the SAME inputs/idempotency key, bounded;
// nothing else is retried. A deadlock (40P01) that happens at all is reported and fails the "no deadlock" check.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  begin,
  checkoutOnce,
  cleanupRun,
  createMember,
  createStore,
  openDisposableDb,
  retryStats,
  withRetry,
} from "../lib/db-fixture.mjs";

const { connect, admin, dbName } = await openDisposableDb();
console.log(`target: disposable database ${dbName}`);
const run = randomUUID().slice(0, 8);
const N = 8; // connections
let A, B;
const users = [];
const initial = new Map(); // variant -> stock inserted directly (no movement)
const holders = [];
const newStores = []; // Stores created by test 9, removed in cleanup
const reconnect = connect;

const one = async (sql, params) => (await admin.query(sql, params)).rows[0];
const cart = (...lines) => JSON.stringify(lines.map(([variant_id, quantity]) => ({ variant_id, quantity })));

let seq = 0;
async function newProduct(storeId) {
  const id = randomUUID();
  await admin.query("insert into public.products (id, store_id, name) values ($1,$2,$3)", [id, storeId, `sr-${run}`]);
  return id;
}
const productOf = new Map();
async function newVariant(storeId, stock) {
  if (!productOf.has(storeId)) productOf.set(storeId, await newProduct(storeId));
  const id = randomUUID();
  await admin.query(
    "insert into public.product_variants (id, store_id, product_id, name, sku, price_satang, stock) values ($1,$2,$3,'v',$4,100,$5)",
    [id, storeId, productOf.get(storeId), `SR-${run}-${seq++}`, stock],
  );
  initial.set(id, stock);
  return id;
}

/** An RPC call in its own transaction. {ok:true,r} or {ok:false,code,sqlstate}. 40001/40P01 retried (same args). */
async function rpc(h, uid, sql, params, op) {
  try {
    return await withRetry(op, async () => {
      await begin(h.c, uid);
      try {
        const { rows } = await h.c.query(sql, params);
        await h.c.query("commit");
        return { ok: true, r: rows[0].r };
      } catch (e) {
        await h.c.query("rollback");
        if (e.code === "40001" || e.code === "40P01") throw e;
        return { ok: false, code: e.message, sqlstate: e.code };
      }
    });
  } catch (e) {
    return { ok: false, code: e.message, sqlstate: e.sqlstate ?? e.code };
  }
}
const ADJ = "select public.adjust_stock($1::uuid,$2::uuid,$3,$4::int,'race') as r";
const CANCEL = "select public.cancel_order($1::uuid,$2::uuid,'race') as r";
const adjust = (h, uid, store, v, mode, q) => rpc(h, uid, ADJ, [store, v, mode, q], "adjust_stock");
const cancel = (h, uid, store, o) => rpc(h, uid, CANCEL, [store, o], "cancel_order");
const checkout = (h, uid, store, items, key) =>
  checkoutOnce({ holder: h, reconnect, admin, uid, storeId: store, items, price: 100, key, op: "checkout" });

/** stock must equal what was inserted plus the sum of its movements, never negative, movements in the variant's Store. */
async function balanced(v, store) {
  const r = await one(
    `select (select stock from public.product_variants where id=$1)::int as stock,
            (select coalesce(sum(delta),0) from public.stock_movements where variant_id=$1)::int as net,
            (select count(*) from public.stock_movements where variant_id=$1 and store_id <> $2)::int as foreign_rows`,
    [v, store],
  );
  assert.equal(r.stock, initial.get(v) + r.net, `stock ${r.stock} != initial ${initial.get(v)} + movements ${r.net}`);
  assert.ok(r.stock >= 0, "negative stock");
  assert.equal(r.foreign_rows, 0, "movement row in another Store");
  return r.stock;
}
const stockOf = async (v) => (await one("select stock::int as s from public.product_variants where id=$1", [v])).s;
const orderCount = async (key) => (await one("select count(*)::int as n from public.orders where client_request_id=$1", [key])).n;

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

let a1, a2, b1, b2, both;
try {
  A = await createStore(admin, `sr-A-${run}`);
  B = await createStore(admin, `sr-B-${run}`);
  a1 = await createMember(admin, { storeId: A, tag: "sr-a1" });
  a2 = await createMember(admin, { storeId: A, tag: "sr-a2" });
  b1 = await createMember(admin, { storeId: B, tag: "sr-b1" });
  b2 = await createMember(admin, { storeId: B, tag: "sr-b2" });
  both = await createMember(admin, { storeId: A, tag: "sr-both" });
  await admin.query("insert into public.store_members (store_id, user_id, role) values ($1,$2,'seller')", [B, both]);
  users.push(a1, a2, b1, b2, both);
  for (let i = 0; i < N; i++) holders.push({ c: await connect() });
  const [h0, h1, h2, h3] = holders;

  await test("1. concurrent checkout in Store A and Store B (30 rounds): both succeed, each order stays in its Store", async () => {
    for (let r = 0; r < 30; r++) {
      const [va, vb] = [await newVariant(A, 1), await newVariant(B, 1)];
      const [x, y] = await Promise.all([
        checkout(h0, a1, A, cart([va, 1])),
        checkout(h1, b1, B, cart([vb, 1])),
      ]);
      assert.ok(x.ok && y.ok, `round ${r}: ${JSON.stringify([x, y])}`);
      assert.equal(await balanced(va, A), 0);
      assert.equal(await balanced(vb, B), 0);
      const o = await one(
        `select (select store_id from public.orders where client_request_id=$1) as sa,
                (select store_id from public.orders where client_request_id=$2) as sb`,
        [x.key, y.key],
      );
      assert.deepEqual([o.sa, o.sb], [A, B]);
    }
  });

  await test("2. same idempotency key in two Stores at once (a user in both): one order, the other call VALIDATION", async () => {
    for (let r = 0; r < 20; r++) {
      const [va, vb] = [await newVariant(A, 5), await newVariant(B, 5)];
      const key = randomUUID();
      const [x, y] = await Promise.all([
        checkout(h0, both, A, cart([va, 1]), key),
        checkout(h1, both, B, cart([vb, 1]), key),
      ]);
      const wins = [x, y].filter((q) => q.ok);
      const losses = [x, y].filter((q) => !q.ok);
      assert.equal(wins.length, 1, `round ${r}: ${JSON.stringify([x, y])}`);
      assert.equal(losses[0].code, "VALIDATION", `round ${r}: loser got ${losses[0].code}`);
      assert.equal(await orderCount(key), 1);
      const [sa, sb] = [await balanced(va, A), await balanced(vb, B)];
      assert.equal(sa + sb, 9, "exactly one unit sold across both Stores");
    }
  });

  await test("3. concurrent adjust_stock on one variant in one Store (8 sessions, add/remove): no lost update", async () => {
    for (let r = 0; r < 10; r++) {
      const v = await newVariant(A, 100);
      const out = await Promise.all(
        holders.map((h, i) => adjust(h, i % 2 ? a1 : a2, A, v, i % 2 ? "add" : "remove", i + 1)),
      );
      assert.ok(out.every((q) => q.ok), JSON.stringify(out.filter((q) => !q.ok)));
      const expected = 100 + holders.reduce((s, _, i) => s + (i % 2 ? i + 1 : -(i + 1)), 0);
      assert.equal(await balanced(v, A), expected);
      const n = await one("select count(*)::int n from public.stock_movements where variant_id=$1", [v]);
      assert.equal(n.n, N);
    }
  });

  await test("4. concurrent adjustments across Stores, plus cross-Store attempts: isolated, refused with FORBIDDEN/NOT_FOUND", async () => {
    for (let r = 0; r < 10; r++) {
      const [va, vb] = [await newVariant(A, 10), await newVariant(B, 10)];
      const out = await Promise.all([
        adjust(h0, a1, A, va, "add", 3),
        adjust(h1, b1, B, vb, "add", 4),
        adjust(h2, a2, B, vb, "add", 99), // a2 is not a member of B
        adjust(h3, b2, A, va, "add", 99), // b2 is not a member of A
        adjust(holders[4], a1, A, vb, "add", 99), // member of A, but the variant belongs to B
        adjust(holders[5], b1, B, va, "add", 99),
      ]);
      assert.ok(out[0].ok && out[1].ok, JSON.stringify(out.slice(0, 2)));
      assert.deepEqual(out.slice(2, 4).map((q) => q.code), ["FORBIDDEN", "FORBIDDEN"]);
      assert.deepEqual(out.slice(4).map((q) => q.code), ["NOT_FOUND", "NOT_FOUND"]);
      assert.equal(await balanced(va, A), 13);
      assert.equal(await balanced(vb, B), 14);
    }
  });

  await test("5. concurrent cancellation of the same order: one wins, one ALREADY_CANCELLED, stock restored once", async () => {
    for (let r = 0; r < 20; r++) {
      const v = await newVariant(A, 3);
      const o = await checkout(h0, a1, A, cart([v, 1])); // price is fixed at 100 per unit
      assert.ok(o.ok);
      const id = (await one("select id from public.orders where client_request_id=$1", [o.key])).id;
      assert.equal(await stockOf(v), 2);
      const [x, y] = await Promise.all([cancel(h1, a1, A, id), cancel(h2, a2, A, id)]);
      const wins = [x, y].filter((q) => q.ok);
      assert.equal(wins.length, 1, `round ${r}: ${JSON.stringify([x, y])}`);
      assert.equal([x, y].find((q) => !q.ok).code, "ALREADY_CANCELLED");
      assert.equal(await balanced(v, A), 3, "restored exactly once");
      const n = await one("select count(*)::int n from public.stock_movements where variant_id=$1 and type='cancel_restore'", [v]);
      assert.equal(n.n, 1);
    }
  });

  await test("6. concurrent cancellations in different Stores: both succeed, each restores only its own Store", async () => {
    for (let r = 0; r < 20; r++) {
      const [va, vb] = [await newVariant(A, 2), await newVariant(B, 2)];
      const [oa, ob] = [await checkout(h0, a1, A, cart([va, 1])), await checkout(h1, b1, B, cart([vb, 1]))];
      const ids = (
        await admin.query("select id, store_id from public.orders where client_request_id = any($1)", [[oa.key, ob.key]])
      ).rows;
      const ia = ids.find((q) => q.store_id === A).id;
      const ib = ids.find((q) => q.store_id === B).id;
      const [x, y, z] = await Promise.all([
        cancel(h2, a2, A, ia),
        cancel(h3, b2, B, ib),
        cancel(holders[4], a1, B, ib), // a1 is not a member of B
      ]);
      assert.ok(x.ok && y.ok, JSON.stringify([x, y]));
      assert.equal(z.code, "FORBIDDEN");
      assert.equal(await balanced(va, A), 2);
      assert.equal(await balanced(vb, B), 2);
    }
  });

  await test("7. checkout races cancellation of the order that holds the last unit (30 rounds): outcomes consistent", async () => {
    for (let r = 0; r < 30; r++) {
      const v = await newVariant(A, 1);
      const first = await checkout(h0, a1, A, cart([v, 1]));
      assert.ok(first.ok);
      assert.equal(await stockOf(v), 0);
      const id = (await one("select id from public.orders where client_request_id=$1", [first.key])).id;
      const [c, k] = await Promise.all([cancel(h1, a1, A, id), checkout(h2, a2, A, cart([v, 1]))]);
      assert.ok(c.ok, JSON.stringify(c));
      // cancel first -> restored, new checkout takes the unit (stock 0); checkout first -> OUT_OF_STOCK, then restore (stock 1)
      if (k.ok) assert.equal(await balanced(v, A), 0);
      else {
        assert.equal(k.code, "OUT_OF_STOCK");
        assert.equal(await balanced(v, A), 1);
      }
    }
  });

  await test("8. checkout races a stock adjustment of the last unit (30 rounds): exactly one wins", async () => {
    for (let r = 0; r < 30; r++) {
      const v = await newVariant(A, 1);
      const [k, a] = await Promise.all([checkout(h0, a1, A, cart([v, 1])), adjust(h1, a2, A, v, "remove", 1)]);
      assert.equal([k.ok, a.ok].filter(Boolean).length, 1, `round ${r}: ${JSON.stringify([k, a])}`);
      assert.equal(k.ok ? "ok" : k.code, k.ok ? "ok" : "OUT_OF_STOCK");
      assert.equal(a.ok ? "ok" : a.code, a.ok ? "ok" : "VALIDATION");
      assert.equal(await balanced(v, A), 0);
    }
  });

  await test("9. concurrent init_store_settings (8 sessions, Owner + Seller + other Store's Owner): one row, one created=true, Seller/other Owner FORBIDDEN (20 rounds)", async () => {
    const INIT = "select public.init_store_settings($1::uuid) as r";
    for (let r = 0; r < 20; r++) {
      const fresh = await createStore(admin, `sr-init-${run}-${r}`);
      newStores.push(fresh);
      const owner = await createMember(admin, { storeId: fresh, role: "owner", tag: "sr-io" });
      const seller = await createMember(admin, { storeId: fresh, tag: "sr-is" });
      users.push(owner, seller);
      const out = await Promise.all([
        ...holders.slice(0, 6).map((h) => rpc(h, owner, INIT, [fresh], "init_store_settings")),
        rpc(holders[6], seller, INIT, [fresh], "init_store_settings"),
        rpc(holders[7], a1, INIT, [fresh], "init_store_settings"), // a1 is a member of Store A only
      ]);
      const ok = out.slice(0, 6);
      assert.ok(ok.every((q) => q.ok), JSON.stringify(ok.filter((q) => !q.ok)));
      assert.equal(ok.filter((q) => q.r.created).length, 1, "exactly one creator");
      assert.deepEqual(out.slice(6).map((q) => q.code), ["FORBIDDEN", "FORBIDDEN"]);
      const n = await one("select count(*)::int n from public.settings where store_id = $1", [fresh]);
      assert.equal(n.n, 1, "one settings row");
    }
  });

  await test("10. archive races checkout and stock adjustment (separate sessions, 25 rounds): every write either commits before the archive or is refused with STORE_ARCHIVED", async () => {
    const F = await createStore(admin, `sr-arch-${run}`);
    newStores.push(F);
    const owner = await createMember(admin, { storeId: F, role: "owner", tag: "sr-ao" });
    const sellerF = await createMember(admin, { storeId: F, tag: "sr-as" });
    users.push(owner, sellerF);
    for (let r = 0; r < 25; r++) {
      await admin.query("update public.stores set is_active = true where id = $1", [F]);
      const v = await newVariant(F, 50);
      const [arch, c1, c2, c3, adj1, adj2] = await Promise.all([
        rpc(holders[0], owner, "select public.set_store_active($1::uuid, false) as r", [F], "set_store_active"),
        checkout(holders[1], sellerF, F, cart([v, 1])),
        checkout(holders[2], sellerF, F, cart([v, 1])),
        checkout(holders[3], sellerF, F, cart([v, 1])),
        adjust(holders[4], sellerF, F, v, "add", 2),
        adjust(holders[5], sellerF, F, v, "remove", 1),
      ]);
      assert.ok(arch.ok, JSON.stringify(arch));
      const writes = [c1, c2, c3, adj1, adj2];
      for (const w of writes)
        assert.ok(w.ok || w.code === "STORE_ARCHIVED", `round ${r}: unexpected ${JSON.stringify(w)}`);
      const sold = [c1, c2, c3].filter((w) => w.ok).length;
      const orders = await one(
        "select count(*)::int n from public.orders o join public.order_items i on i.order_id = o.id where i.variant_id = $1",
        [v],
      );
      assert.equal(orders.n, sold, "an order exists for every OK checkout and for no refused one");
      assert.equal((await one("select is_active from public.stores where id = $1", [F])).is_active, false);
      const before = await balanced(v, F);
      // nothing can sneak in after the archive has committed
      const late = await checkout(holders[6], sellerF, F, cart([v, 1]));
      assert.equal(late.code, "STORE_ARCHIVED");
      assert.equal(await balanced(v, F), before, "stock unchanged after the archive");
    }
  });

  await test("11. archive / unarchive toggled concurrently with checkouts (20 rounds): the books always balance", async () => {
    const F = await createStore(admin, `sr-flip-${run}`);
    newStores.push(F);
    const owner = await createMember(admin, { storeId: F, role: "owner", tag: "sr-fo" });
    const sellerF = await createMember(admin, { storeId: F, tag: "sr-fs" });
    users.push(owner, sellerF);
    for (let r = 0; r < 20; r++) {
      await admin.query("update public.stores set is_active = true where id = $1", [F]);
      const v = await newVariant(F, 30);
      const out = await Promise.all([
        rpc(holders[0], owner, "select public.set_store_active($1::uuid, false) as r", [F], "set_store_active"),
        rpc(holders[1], owner, "select public.set_store_active($1::uuid, true) as r", [F], "set_store_active"),
        rpc(holders[2], owner, "select public.set_store_active($1::uuid, false) as r", [F], "set_store_active"),
        checkout(holders[3], sellerF, F, cart([v, 1])),
        checkout(holders[4], sellerF, F, cart([v, 1])),
        adjust(holders[5], sellerF, F, v, "add", 1),
      ]);
      assert.ok(out.slice(0, 3).every((q) => q.ok), JSON.stringify(out.slice(0, 3)));
      for (const w of out.slice(3)) assert.ok(w.ok || w.code === "STORE_ARCHIVED", JSON.stringify(w));
      const sold = out.slice(3, 5).filter((w) => w.ok).length;
      const o = await one("select count(*)::int n from public.order_items where variant_id = $1", [v]);
      assert.equal(o.n, sold);
      await balanced(v, F);
    }
  });

  await test("global: no cross-Store rows, no negative stock, no idle transactions, no deadlock/serialization failures", async () => {
    const x = await one(
      `select
        (select count(*) from public.order_items i join public.orders o on o.id=i.order_id where i.store_id<>o.store_id)::int as items,
        (select count(*) from public.order_items i join public.product_variants v on v.id=i.variant_id where i.store_id<>v.store_id)::int as itemvar,
        (select count(*) from public.stock_movements m join public.product_variants v on v.id=m.variant_id where m.store_id<>v.store_id)::int as mov,
        (select count(*) from public.product_variants where store_id = any($1) and stock<0)::int as neg,
        (select count(*) from pg_stat_activity where state like 'idle in transaction%' and pid<>pg_backend_pid())::int as idle`,
      [[A, B]],
    );
    assert.deepEqual(x, { items: 0, itemvar: 0, mov: 0, neg: 0, idle: 0 });
    console.log(`      retries: 40001=${retryStats["40001"]} 40P01=${retryStats["40P01"]} exhausted=${retryStats.exhausted.length}`);
    assert.equal(retryStats["40P01"], 0, "deadlock detected (40P01)");
    assert.equal(retryStats.exhausted.length, 0, `retries exhausted: ${retryStats.exhausted}`);
  });
} finally {
  await Promise.allSettled(holders.map((h) => h.c.end()));
  if (A) await cleanupRun(admin, { storeIds: [A, B, ...newStores].filter(Boolean), userIds: users });
  await admin.end();
}

const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} cross-Store concurrency tests passed`);
process.exit(failed ? 1 : 0);
