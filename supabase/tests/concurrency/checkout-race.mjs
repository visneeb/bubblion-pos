// Concurrency tests for checkout(): real, independent PostgreSQL connections (pgTAP is single-session).
// Needs migration 604 (Store-scoped checkout). Runs only against a DISPOSABLE local database you name
// explicitly:  DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/m6c3_race node supabase/tests/concurrency/checkout-race.mjs
// It creates its own Store and members (never Comic Square) and removes only its own rows.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  begin,
  cleanupRun,
  createMember,
  createStore,
  openDisposableDb,
} from "../lib/db-fixture.mjs";

const { connect, admin: adminConn, dbName } = await openDisposableDb();
console.log(`target: disposable database ${dbName}`);
const run = randomUUID().slice(0, 8);
let storeId;
const sellers = [];
const productId = randomUUID();
const variantIds = [];

const cart = (...lines) =>
  JSON.stringify(
    lines.map(([variant_id, quantity]) => ({ variant_id, quantity })),
  );
const REGISTER = "select public.begin_checkout_attempt($1::uuid, $2::uuid)"; // 609: register the key first (same transaction)
const CHECKOUT =
  "select public.checkout($1::uuid, $2::uuid, $3::jsonb, 'promptpay_qr', null, $4::bigint) as r";

/** One checkout in its own transaction. Resolves {ok, replayed} or {ok:false, code}. */
async function checkout(client, uid, items, price, requestId = randomUUID()) {
  await begin(client, uid);
  try {
    await client.query(REGISTER, [storeId, requestId]);
    const { rows } = await client.query(CHECKOUT, [storeId, requestId, items, price]);
    await client.query("commit");
    return { ok: true, replayed: rows[0].r.replayed };
  } catch (e) {
    await client.query("rollback");
    return { ok: false, code: e.message, sqlstate: e.code };
  }
}

let admin;
let seq = 0;
async function newVariant(stock, price = 100) {
  const id = randomUUID();
  await admin.query(
    "insert into public.product_variants (id, store_id, product_id, name, sku, price_satang, stock) values ($1,$2,$3,$4,$5,$6,$7)",
    [id, storeId, productId, "v", `RACE-${run}-${seq++}`, price, stock],
  );
  variantIds.push(id);
  return id;
}
const one = async (sql, params) => (await admin.query(sql, params)).rows[0];
async function state(variantId) {
  return one(
    `select
      (select stock from public.product_variants where id = $1)::int as stock,
      (select count(*) from public.order_items i join public.orders o on o.id = i.order_id
         where i.variant_id = $1 and o.status = 'completed')::int as items,
      (select count(distinct i.order_id) from public.order_items i where i.variant_id = $1)::int as orders,
      (select count(*) from public.stock_movements where variant_id = $1 and type = 'sale')::int as sales,
      (select coalesce(sum(delta), 0) from public.stock_movements where variant_id = $1)::int as net`,
    [variantId],
  );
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
  admin = adminConn;
  storeId = await createStore(admin, `race-${run}`);
  for (let i = 0; i < 10; i++)
    sellers.push(await createMember(admin, { storeId, tag: `race-${run}` }));
  await admin.query("insert into public.products (id, store_id, name) values ($1, $2, $3)", [
    productId,
    storeId,
    `race-${run}`,
  ]);
  const conns = await Promise.all(sellers.map(() => connect()));

  await test("2 sellers, stock 1, qty 1, released together (50 rounds): exactly one wins", async () => {
    for (let round = 0; round < 50; round++) {
      const v = await newVariant(1);
      const [a, b] = await Promise.all([
        checkout(conns[0], sellers[0], cart([v, 1]), 100),
        checkout(conns[1], sellers[1], cart([v, 1]), 100),
      ]);
      const wins = [a, b].filter((r) => r.ok);
      const losses = [a, b].filter((r) => !r.ok);
      assert.equal(
        wins.length,
        1,
        `round ${round}: expected one success, got ${JSON.stringify([a, b])}`,
      );
      assert.equal(
        losses[0].code,
        "OUT_OF_STOCK",
        `round ${round}: loser got ${losses[0].code}`,
      );
      const s = await state(v);
      assert.deepEqual(
        s,
        { stock: 0, items: 1, orders: 1, sales: 1, net: -1 },
        `round ${round}: ${JSON.stringify(s)}`,
      );
    }
  });

  await test("deterministic: B blocks on the row lock until A commits, then sees stock 0", async () => {
    const v = await newVariant(1);
    await begin(conns[0], sellers[0]);
    const aKey = randomUUID();
    await conns[0].query(REGISTER, [storeId, aKey]);
    const a = await conns[0].query(CHECKOUT, [storeId, aKey, cart([v, 1]), 100]); // A holds the row lock, uncommitted
    assert.equal(a.rows[0].r.replayed, false);

    let bSettled = false;
    const bPromise = checkout(conns[1], sellers[1], cart([v, 1]), 100).then(
      (r) => ((bSettled = true), r),
    );
    let waiting = 0;
    for (let i = 0; i < 50 && !waiting; i++) {
      await new Promise((r) => setTimeout(r, 100));
      waiting = (
        await one(`select count(*)::int as n from pg_stat_activity
        where wait_event_type = 'Lock' and query like '%public.checkout%' and pid <> pg_backend_pid()`)
      ).n;
    }
    assert.ok(waiting >= 1, "B never showed up waiting on a lock");
    assert.equal(bSettled, false, "B finished while A still held the lock");

    await conns[0].query("commit");
    const b = await bPromise;
    assert.equal(b.ok, false);
    assert.equal(b.code, "OUT_OF_STOCK");
    assert.deepEqual(await state(v), {
      stock: 0,
      items: 1,
      orders: 1,
      sales: 1,
      net: -1,
    });
  });

  await test("10 sellers, stock 3: exactly 3 succeed, 7 OUT_OF_STOCK", async () => {
    const v = await newVariant(3);
    const rs = await Promise.all(
      conns.map((c, i) => checkout(c, sellers[i], cart([v, 1]), 100)),
    );
    assert.equal(rs.filter((r) => r.ok).length, 3);
    assert.equal(
      rs.filter((r) => !r.ok && r.code === "OUT_OF_STOCK").length,
      7,
      JSON.stringify(rs),
    );
    assert.deepEqual(await state(v), {
      stock: 0,
      items: 3,
      orders: 3,
      sales: 3,
      net: -3,
    });
  });

  await test("same client_request_id sent twice at once: one order, one deduction, one replay", async () => {
    const v = await newVariant(5);
    const id = randomUUID();
    const [a, b] = await Promise.all([
      checkout(conns[0], sellers[0], cart([v, 1]), 100, id),
      checkout(conns[1], sellers[0], cart([v, 1]), 100, id),
    ]);
    assert.ok(a.ok && b.ok, JSON.stringify([a, b]));
    assert.deepEqual([a.replayed, b.replayed].sort(), [false, true]);
    assert.deepEqual(await state(v), {
      stock: 4,
      items: 1,
      orders: 1,
      sales: 1,
      net: -1,
    });
  });

  await test("opposite line order across two carts never deadlocks (20 rounds)", async () => {
    for (let round = 0; round < 20; round++) {
      const x = await newVariant(2);
      const y = await newVariant(2);
      const [a, b] = await Promise.all([
        checkout(conns[0], sellers[0], cart([x, 1], [y, 1]), 200),
        checkout(conns[1], sellers[1], cart([y, 1], [x, 1]), 200),
      ]);
      assert.ok(a.ok && b.ok, `round ${round}: ${JSON.stringify([a, b])}`);
      assert.deepEqual(
        [await state(x), await state(y)],
        [
          { stock: 0, items: 2, orders: 2, sales: 2, net: -2 },
          { stock: 0, items: 2, orders: 2, sales: 2, net: -2 },
        ],
      );
    }
  });

  await test("global invariants: no half-written orders, no stuck transactions, stock = movements", async () => {
    const half = await one(
      `select count(*)::int as n from public.orders o
      where o.seller_id = any($1) and not exists (select 1 from public.order_items i where i.order_id = o.id)`,
      [sellers],
    );
    assert.equal(half.n, 0, "orders without items");
    const orphan = await one(
      `select count(*)::int as n from public.order_items i
      join public.product_variants v on v.id = i.variant_id
      where v.product_id = $1 and not exists (select 1 from public.stock_movements m where m.order_item_id = i.id and m.type = 'sale')`,
      [productId],
    );
    assert.equal(orphan.n, 0, "order items without a sale movement");
    const idle = await one(
      "select count(*)::int as n from pg_stat_activity where state like 'idle in transaction%' and pid <> pg_backend_pid()",
    );
    assert.equal(idle.n, 0, "sessions left in an open transaction");
    const bad = await one(
      `select count(*)::int as n from public.product_variants where product_id = $1 and stock < 0`,
      [productId],
    );
    assert.equal(bad.n, 0);
  });

  await Promise.all(conns.map((c) => c.end()));
} finally {
  if (admin) {
    // cleanup of this run's Store and users only
    if (storeId) await cleanupRun(admin, { storeIds: [storeId], userIds: sellers });
    await admin.end();
  }
}

const failed = results.filter(([, ok]) => !ok).length;
console.log(
  `\n${results.length - failed}/${results.length} concurrency tests passed`,
);
process.exit(failed ? 1 : 0);
