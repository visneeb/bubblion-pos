// Checkout-vs-discard race tests (M6C-7): real, independent PostgreSQL connections.
// Needs migration 608. DISPOSABLE local database only, named explicitly:
//   DB_URL=postgresql://postgres:postgres@127.0.0.1:54398/m6c3_x node supabase/tests/concurrency/attempt-race.mjs
// Guarantee under test: once discard_checkout_attempt returned 'discarded', no request with that key can ever create an Order;
// and a key has an Order XOR a tombstone, never both. Creates its own Stores, removes only its own rows.
// Retry policy: only 40001/40P01 (same key, bounded); nothing else is retried; uncertain connection loss -> read back by the key.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  begin,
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
const holders = [];
const stores = [];
const users = [];
const initial = new Map();
const one = async (sql, p) => (await admin.query(sql, p)).rows[0];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const cart = (v) => JSON.stringify([{ variant_id: v, quantity: 1 }]);

let seq = 0;
async function newStore() {
  const s = await createStore(admin, `ar-${run}-${seq++}`);
  stores.push(s);
  const p = randomUUID();
  await admin.query("insert into public.products (id, store_id, name) values ($1,$2,'p')", [p, s]);
  return { s, p };
}
async function newVariant(st, stock = 5) {
  const id = randomUUID();
  await admin.query(
    "insert into public.product_variants (id, store_id, product_id, name, sku, price_satang, stock) values ($1,$2,$3,'v',$4,100,$5)",
    [id, st.s, st.p, `AR-${run}-${seq++}`, stock],
  );
  initial.set(id, stock);
  return id;
}
async function seller(store, role = "seller") {
  const u = await createMember(admin, { storeId: store, role, tag: "ar" });
  users.push(u);
  return u;
}
const CO = "select public.checkout($1::uuid,$2::uuid,$3::jsonb,'promptpay_qr',null,100::bigint) as r";
const DI = "select public.discard_checkout_attempt($1::uuid,$2::uuid) as r";

/** Opens a transaction as uid on h and runs sql, leaving it OPEN. Returns controls. */
async function open(h, uid, sql, params) {
  await begin(h.c, uid);
  const r = await h.c.query(sql, params);
  return { r: r.rows[0].r, commit: () => h.c.query("commit"), rollback: () => h.c.query("rollback") };
}
/** A whole call in its own transaction. 40001/40P01 retried with the same args. */
async function call(h, uid, sql, params, op) {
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
// Real flow (609): the key is REGISTERED in its own committed transaction BEFORE checkout / discard is sent.
const REG = "select public.begin_checkout_attempt($1::uuid,$2::uuid) as r";
const register = (h, u, st, key) => call(h, u, REG, [st.s, key], "register");
const checkout = async (h, u, st, key, v) => {
  const g = await register(h, u, st, key);
  return g.ok ? call(h, u, CO, [st.s, key, cart(v)], "checkout") : g;
};
async function openCheckout(h, uid, st, key, v) {
  const g = await register(h, uid, st, key);
  assert.ok(g.ok, JSON.stringify(g));
  return open(h, uid, CO, [st.s, key, cart(v)]);
}
async function openDiscard(h, uid, st, key) {
  const g = await register(h, uid, st, key);
  assert.ok(g.ok, JSON.stringify(g));
  return open(h, uid, DI, [st.s, key]);
}
const discard = (h, u, st, key) => call(h, u, DI, [st.s, key], "discard");
/** Pending-or-settled probe: resolves "pending" if p has not settled after ms. */
const state = (p, ms = 400) => Promise.race([p.then(() => "settled"), sleep(ms).then(() => "pending")]);

const orders = async (key) => (await one("select count(*)::int n from public.orders where client_request_id=$1", [key])).n;
const tombs = async (key) => (await one("select count(*)::int n from public.discarded_attempts where client_request_id=$1", [key])).n;
const stockOf = async (v) => (await one("select stock::int s from public.product_variants where id=$1", [v])).s;
/** The invariants that must hold for every key at every moment we look. */
async function invariants(key, v, expectOrder) {
  const [o, t] = [await orders(key), await tombs(key)];
  assert.ok(o + t <= 1, `key has ${o} orders and ${t} tombstones`);
  const net = (await one("select coalesce(sum(delta),0)::int n from public.stock_movements where variant_id=$1", [v])).n;
  const s = await stockOf(v);
  assert.equal(s, initial.get(v) + net, "stock != initial + movements");
  assert.ok(s >= 0, "negative stock");
  const sold = (await one("select count(*)::int n from public.order_items where variant_id=$1", [v])).n;
  assert.equal(net + sold, 0, "stock moved a number of times different from the order lines");
  if (expectOrder !== undefined) assert.equal(o, expectOrder ? 1 : 0, `orders=${o} tombstones=${t}`);
  return { o, t };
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
  for (let i = 0; i < 8; i++) holders.push({ c: await connect() });
  const [h0, h1, h2, h3] = holders;
  const S = await newStore();
  const u = await seller(S.s);

  await test("1. checkout transaction held open, discard attempted: discard waits, then reports the SAME order (no tombstone)", async () => {
    const v = await newVariant(S), key = randomUUID();
    const held = await openCheckout(h0, u, S, key, v);
    const d = discard(h1, u, S, key);
    assert.equal(await state(d), "pending", "discard did not wait for the in-flight checkout");
    await held.commit();
    const r = await d;
    assert.ok(r.ok && r.r.status === "completed" && r.r.order_id === held.r.order_id, JSON.stringify(r));
    await invariants(key, v, true);
    assert.equal(await tombs(key), 0);
  });

  await test("2. discard held open, checkout attempted: checkout waits, then ATTEMPT_DISCARDED (no order, stock unchanged)", async () => {
    const v = await newVariant(S), key = randomUUID();
    const held = await openDiscard(h0, u, S, key);
    assert.equal(held.r.status, "discarded");
    const c = checkout(h1, u, S, key, v);
    assert.equal(await state(c), "pending", "checkout did not wait for the in-flight discard");
    await held.commit();
    const r = await c;
    assert.ok(!r.ok && r.code === "ATTEMPT_DISCARDED", JSON.stringify(r));
    await invariants(key, v, false);
    assert.equal(await stockOf(v), 5);
    assert.equal(await tombs(key), 1);
  });

  await test("3. discard held open then ROLLED BACK: the waiting checkout succeeds", async () => {
    const v = await newVariant(S), key = randomUUID();
    const held = await openDiscard(h0, u, S, key);
    const c = checkout(h1, u, S, key, v);
    assert.equal(await state(c), "pending");
    await held.rollback();
    const r = await c;
    assert.ok(r.ok, JSON.stringify(r));
    await invariants(key, v, true);
    assert.equal(await tombs(key), 0);
  });

  await test("4. checkout held longer than the discard lock timeout: discard says ATTEMPT_BUSY (retryable), a later retry says completed", async () => {
    const v = await newVariant(S), key = randomUUID();
    const held = await openCheckout(h0, u, S, key, v);
    const r1 = await discard(h1, u, S, key);
    assert.ok(!r1.ok && r1.code === "ATTEMPT_BUSY", JSON.stringify(r1));
    assert.equal(await tombs(key), 0, "a busy discard must not leave a tombstone");
    await held.commit();
    const r2 = await discard(h1, u, S, key);
    assert.ok(r2.ok && r2.r.status === "completed", JSON.stringify(r2));
    await invariants(key, v, true);
  });

  await test("5. checkout rolled back (e.g. out of stock): nothing persisted, the same key may be sent again and discard says discarded", async () => {
    const v = await newVariant(S, 0), key = randomUUID();
    const r = await checkout(h0, u, S, key, v);
    assert.ok(!r.ok && r.code === "OUT_OF_STOCK", JSON.stringify(r));
    await invariants(key, v, false);
    assert.equal(await tombs(key), 0);
    await admin.query("update public.product_variants set stock=3 where id=$1", [v]);
    initial.set(v, 3);
    assert.ok((await checkout(h0, u, S, key, v)).ok, "same key could not be reused after a failed checkout");
    await invariants(key, v, true);
  });

  await test("6. two retries of each: two checkouts at once, then two discards at once (same key): one order, stock once, discards agree", async () => {
    for (let i = 0; i < 15; i++) {
      const v = await newVariant(S), key = randomUUID();
      const [a, b] = await Promise.all([checkout(h0, u, S, key, v), checkout(h1, u, S, key, v)]);
      assert.ok(a.ok && b.ok, JSON.stringify([a, b]));
      assert.equal([a, b].filter((x) => !x.r.replayed).length, 1, "both created the order");
      const [d1, d2] = await Promise.all([discard(h2, u, S, key), discard(h3, u, S, key)]);
      assert.ok([d1, d2].every((d) => d.ok && d.r.status === "completed"), JSON.stringify([d1, d2]));
      await invariants(key, v, true);
    }
    for (let i = 0; i < 15; i++) {
      const v = await newVariant(S), key = randomUUID();
      assert.ok((await register(h2, u, S, key)).ok);
      const [d1, d2] = await Promise.all([discard(h2, u, S, key), discard(h3, u, S, key)]);
      assert.ok([d1, d2].every((d) => d.ok && d.r.status === "discarded"), JSON.stringify([d1, d2]));
      assert.equal(await tombs(key), 1);
      const [a, b] = await Promise.all([checkout(h0, u, S, key, v), checkout(h1, u, S, key, v)]);
      assert.ok([a, b].every((x) => !x.ok && x.code === "ATTEMPT_DISCARDED"), JSON.stringify([a, b]));
      await invariants(key, v, false);
    }
  });

  await test("7. randomized simultaneous checkout vs discard (200 rounds, retries of both): never an order AND a tombstone; the answers agree with the final state", async () => {
    const tally = { completedWins: 0, discardWins: 0 };
    for (let i = 0; i < 200; i++) {
      const v = await newVariant(S), key = randomUUID();
      assert.ok((await register(h0, u, S, key)).ok);
      const calls = [
        () => checkout(h0, u, S, key, v),
        () => discard(h1, u, S, key),
        () => checkout(h2, u, S, key, v),
        () => discard(h3, u, S, key),
      ].sort(() => Math.random() - 0.5);
      const out = await Promise.all(
        calls.map(async (f) => {
          await sleep(Math.floor(Math.random() * 15));
          return f();
        }),
      );
      const { o, t } = await invariants(key, v);
      assert.equal(o + t, 1, "neither an order nor a tombstone resulted");
      for (const r of out) {
        if (r.ok && r.r.status === "discarded") assert.equal(t, 1, `discard said discarded but state is order: ${JSON.stringify(out)}`);
        if (r.ok && r.r.status === "completed") assert.equal(o, 1);
        if (r.ok && r.r.order_id !== undefined && r.r.replayed !== undefined) assert.equal(o, 1);
        if (!r.ok) assert.ok(["ATTEMPT_DISCARDED", "ATTEMPT_BUSY"].includes(r.code), JSON.stringify(r));
        if (!r.ok && r.code === "ATTEMPT_DISCARDED") assert.equal(t, 1);
      }
      if (o) tally.completedWins++;
      else tally.discardWins++;
    }
    console.log(`      order won ${tally.completedWins}, discard won ${tally.discardWins}`);
  });

  await test("8. connection lost BEFORE commit: checkout leaves nothing and the same key succeeds; discard leaves nothing and the same key still discards", async () => {
    const v = await newVariant(S), key = randomUUID(), k2 = randomUUID();
    const dead = { c: await connect() };
    dead.c.on("error", () => {});
    await openCheckout(dead, u, S, key, v);
    dead.c.connection.stream.destroy();
    await sleep(300);
    await invariants(key, v, false);
    assert.equal(await tombs(key), 0);
    assert.ok((await checkout(h0, u, S, key, v)).ok, "same key could not be resent");
    await invariants(key, v, true);
    const dead2 = { c: await connect() };
    dead2.c.on("error", () => {});
    await openDiscard(dead2, u, S, k2);
    dead2.c.connection.stream.destroy();
    await sleep(300);
    assert.equal(await tombs(k2), 0);
    const r = await discard(h0, u, S, k2);
    assert.ok(r.ok && r.r.status === "discarded");
  });

  await test("9. connection lost AFTER commit (answer never seen): read back by the original key finds the result, resending the key is idempotent", async () => {
    const v = await newVariant(S), key = randomUUID(), k2 = randomUUID();
    const g = { c: await connect() };
    g.c.on("error", () => {});
    const held = await openCheckout(g, u, S, key, v);
    await held.commit();
    g.c.connection.stream.destroy();
    const found = await one("select id from public.orders where client_request_id=$1", [key]);
    assert.equal(found.id, held.r.order_id);
    const again = await checkout(h0, u, S, key, v);
    assert.ok(again.ok && again.r.replayed === true && again.r.order_id === found.id);
    const g2 = { c: await connect() };
    g2.c.on("error", () => {});
    const hd = await openDiscard(g2, u, S, k2);
    await hd.commit();
    g2.c.connection.stream.destroy();
    assert.equal(await tombs(k2), 1);
    const r = await discard(h0, u, S, k2);
    assert.ok(r.ok && r.r.status === "discarded");
    const c = await checkout(h0, u, S, k2, v);
    assert.ok(!c.ok && c.code === "ATTEMPT_DISCARDED");
    await invariants(key, v, true);
  });

  await test("10. membership revoked during checkout / restored: completed replays the same order, discarded stays discarded, revoked cannot discard", async () => {
    const v = await newVariant(S), k1 = randomUUID(), k2 = randomUUID(), k3 = randomUUID();
    const w = await seller(S.s);
    const held = await openCheckout(h0, w, S, k1, v);
    const rev = admin.query("update public.store_members set is_active=false where store_id=$1 and user_id=$2", [S.s, w]);
    await held.commit();
    await rev;
    assert.equal(await orders(k1), 1, "an order authorized before the revocation was lost");
    const d0 = await discard(h1, w, S, k3);
    assert.ok(!d0.ok && d0.code === "FORBIDDEN");
    const c0 = await checkout(h1, w, S, k1, v);
    assert.ok(!c0.ok && c0.code === "FORBIDDEN");
    assert.equal(await tombs(k3), 0);
    await admin.query("update public.store_members set is_active=true where store_id=$1 and user_id=$2", [S.s, w]);
    const back = await checkout(h1, w, S, k1, v);
    assert.ok(back.ok && back.r.replayed && back.r.order_id === held.r.order_id);
    assert.ok((await register(h1, w, S, k2)).ok);
    const d1 = await discard(h1, w, S, k2);
    assert.equal(d1.r.status, "discarded");
    await admin.query("update public.store_members set is_active=false where store_id=$1 and user_id=$2", [S.s, w]);
    await admin.query("update public.store_members set is_active=true where store_id=$1 and user_id=$2", [S.s, w]);
    const c2 = await checkout(h1, w, S, k2, v);
    assert.ok(!c2.ok && c2.code === "ATTEMPT_DISCARDED");
    await invariants(k1, v, true);
  });

  await test("11. Store archived while an attempt is pending: archive waits for the held checkout; after it, discard works, checkout of a new key is refused, unarchive keeps the tombstone", async () => {
    const T = await newStore(), owner = await seller(T.s, "owner"), w = await seller(T.s);
    const v = await newVariant(T), k1 = randomUUID(), k2 = randomUUID();
    assert.ok((await register(h3, w, T, k2)).ok);
    const held = await openCheckout(h0, w, T, k1, v);
    const arch = call(h1, owner, "select public.set_store_active($1::uuid,false) as r", [T.s], "set_store_active");
    await held.commit();
    const ar = await arch;
    assert.ok(ar.ok, JSON.stringify(ar));
    assert.equal(await orders(k1), 1);
    const d = await discard(h2, w, T, k2);
    assert.ok(d.ok && d.r.status === "discarded", JSON.stringify(d));
    const c = await checkout(h2, w, T, randomUUID(), v);
    assert.ok(!c.ok && c.code === "STORE_ARCHIVED");
    const ok = await call(h1, owner, "select public.set_store_active($1::uuid,true) as r", [T.s], "set_store_active");
    assert.ok(ok.ok);
    const c2 = await checkout(h2, w, T, k2, v);
    assert.ok(!c2.ok && c2.code === "ATTEMPT_DISCARDED");
    await invariants(k2, v, false);
  });

  await test("12. same key in two Stores / by two sellers at once: exactly one wins, the other is VALIDATION; an Owner cannot discard a seller's key", async () => {
    const T = await newStore(), uT = await seller(T.s);
    const w2 = await seller(S.s), owner = await seller(S.s, "owner");
    for (let i = 0; i < 20; i++) {
      const v = await newVariant(S), vt = await newVariant(T), key = randomUUID();
      const both = await createMember(admin, { storeId: S.s, tag: "both" });
      users.push(both);
      await admin.query("insert into public.store_members (store_id,user_id,role) values ($1,$2,'seller')", [T.s, both]);
      const [x, y] = await Promise.all([checkout(h0, both, S, key, v), checkout(h1, both, T, key, vt)]);
      assert.equal([x, y].filter((r) => r.ok).length, 1, JSON.stringify([x, y]));
      assert.ok([x, y].some((r) => !r.ok && r.code === "VALIDATION"));
      const own = randomUUID();
      assert.ok((await register(h3, w2, S, own)).ok);
      const [p, q] = await Promise.all([discard(h2, u, S, key), discard(h3, w2, S, own)]);
      assert.ok(!p.ok && p.code === "VALIDATION", JSON.stringify(p)); // someone else's registered key, whichever Store won
      assert.ok(q.ok && q.r.status === "discarded");
    }
    const k = randomUUID();
    assert.ok((await register(h0, u, S, k)).ok);
    assert.ok((await discard(h0, u, S, k)).ok);
    const od = await discard(h1, owner, S, k);
    assert.ok(!od.ok && od.code === "VALIDATION", JSON.stringify(od));
    const oc = await checkout(h1, owner, S, k, await newVariant(S));
    assert.ok(!oc.ok && oc.code === "VALIDATION");
    void uT;
  });

  await test("13. no arbitrary tombstones: another member discarding a key that is being registered at the same moment never creates one", async () => {
    const w = await seller(S.s);
    for (let i = 0; i < 40; i++) {
      const v = await newVariant(S), key = randomUUID();
      const [a, b] = await Promise.all([register(h0, u, S, key), discard(h1, w, S, key)]);
      assert.ok(a.ok, JSON.stringify(a));
      assert.ok(!b.ok && ["ATTEMPT_UNREGISTERED", "VALIDATION"].includes(b.code), JSON.stringify(b));
      assert.equal(await tombs(key), 0, "a tombstone for someone else's key");
      assert.ok((await checkout(h0, u, S, key, v)).ok, "the legitimate checkout was blocked");
      await invariants(key, v, true);
    }
  });

  await test("14. open-registration cap: 25 concurrent registrations by one seller admit exactly 20, the rest get ATTEMPT_LIMIT, nothing else fails", async () => {
    const cs = await seller(S.s);
    const keys = Array.from({ length: 25 }, () => randomUUID());
    const mine = holders.map(() => []);
    keys.forEach((k, i) => mine[i % holders.length].push(k));
    const out = (
      await Promise.all(holders.map(async (h, i) => {
        const r = [];
        for (const k of mine[i]) r.push(await register(h, cs, S, k));
        return r;
      }))
    ).flat();
    assert.equal(out.filter((r) => r.ok).length, 20, JSON.stringify(out.filter((r) => !r.ok)));
    assert.ok(out.filter((r) => !r.ok).every((r) => r.code === "ATTEMPT_LIMIT"), JSON.stringify(out.filter((r) => !r.ok)));
    const n = (await one("select count(*)::int n from public.checkout_attempts where seller_id=$1", [cs])).n;
    assert.equal(n, 20);
  });

  await test("global: no cross-Store rows, no key with both, no idle transactions, no deadlock, no exhausted retries", async () => {
    const x = await one(
      `select (select count(*) from public.orders o join public.discarded_attempts d using (client_request_id))::int as both_,
              (select count(*) from public.discarded_attempts d where d.store_id = any($1) and not exists (select 1 from public.store_members m where m.store_id=d.store_id and m.user_id=d.seller_id))::int as orphan_,
              (select count(*) from public.product_variants where store_id = any($1) and stock<0)::int as neg,
              (select count(*) from pg_stat_activity where state like 'idle in transaction%' and pid<>pg_backend_pid())::int as idle`,
      [stores],
    );
    assert.deepEqual(x, { both_: 0, orphan_: 0, neg: 0, idle: 0 });
    console.log(`      retries: 40001=${retryStats["40001"]} 40P01=${retryStats["40P01"]} exhausted=${retryStats.exhausted.length}`);
    assert.equal(retryStats["40P01"], 0, "deadlock detected (40P01)");
    assert.equal(retryStats.exhausted.length, 0, `retries exhausted: ${retryStats.exhausted}`);
  });
} finally {
  await Promise.allSettled(holders.map((h) => h.c.end()));
  if (stores.length) await cleanupRun(admin, { storeIds: stores, userIds: users });
  await admin.end();
}

const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} checkout/discard concurrency tests passed`);
process.exit(failed ? 1 : 0);
