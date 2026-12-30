// Member-management concurrency tests (migration 610): real, independent PostgreSQL connections (pgTAP is single-session).
// Runs only against a DISPOSABLE local database you name explicitly:
//   DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/m6e_race node supabase/tests/concurrency/member-race.mjs
// Creates its own Stores and removes only its own rows. 40001 / 40P01 are NOT retried here: for the last-Owner guard a
// deadlock or serialization failure is itself a failure (the guard serialises on the stores row, so none may occur).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { begin, cleanupRun, createMember, createStore, openDisposableDb } from "../lib/db-fixture.mjs";

const { connect, admin, dbName } = await openDisposableDb();
console.log(`target: disposable database ${dbName}`);
const run = randomUUID().slice(0, 8);
const holders = [];
const users = [];
const stores = [];
const one = async (sql, params) => (await admin.query(sql, params)).rows[0];

/** One RPC call in its own transaction as `uid`. {ok:true,r} or {ok:false,code,sqlstate}. */
async function rpc(h, uid, sql, params) {
  await begin(h.c, uid);
  try {
    const { rows } = await h.c.query(sql, params);
    await h.c.query("commit");
    return { ok: true, r: rows[0].r };
  } catch (e) {
    await h.c.query("rollback");
    return { ok: false, code: e.message, sqlstate: e.code };
  }
}
const UPD = "select public.update_store_member($1::uuid,$2::uuid,$3,$4::boolean) as r";
const owners = async (s) =>
  (await one("select count(*)::int n from public.store_members where store_id=$1 and role='owner' and is_active", [s])).n;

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
  for (let i = 0; i < 4; i++) holders.push({ c: await connect() });
  const [h0, h1] = holders;

  await test("1. two Owners demote each other at the same time (40 rounds): exactly one succeeds, the other gets LAST_OWNER, one Owner remains", async () => {
    for (let r = 0; r < 40; r++) {
      const s = await createStore(admin, `mr-${run}-${r}`);
      stores.push(s);
      const p = await createMember(admin, { storeId: s, role: "owner", tag: "mr-p" });
      const q = await createMember(admin, { storeId: s, role: "owner", tag: "mr-q" });
      users.push(p, q);
      const [x, y] = await Promise.all([
        rpc(h0, p, UPD, [s, q, "seller", null]),
        rpc(h1, q, UPD, [s, p, "seller", null]),
      ]);
      const ok = [x, y].filter((z) => z.ok).length;
      const last = [x, y].filter((z) => !z.ok && z.code === "LAST_OWNER").length;
      assert.equal(ok, 1, `round ${r}: ${JSON.stringify([x, y])}`);
      assert.equal(last, 1, `round ${r}: ${JSON.stringify([x, y])}`);
      assert.equal(await owners(s), 1, `round ${r}: owner count`);
    }
  });

  await test("2. two Owners deactivate each other at the same time (40 rounds): one Owner stays active", async () => {
    for (let r = 0; r < 40; r++) {
      const s = await createStore(admin, `mr2-${run}-${r}`);
      stores.push(s);
      const p = await createMember(admin, { storeId: s, role: "owner", tag: "mr2-p" });
      const q = await createMember(admin, { storeId: s, role: "owner", tag: "mr2-q" });
      users.push(p, q);
      const [x, y] = await Promise.all([
        rpc(h0, p, UPD, [s, q, null, false]),
        rpc(h1, q, UPD, [s, p, null, false]),
      ]);
      assert.equal([x, y].filter((z) => z.ok).length, 1, `round ${r}: ${JSON.stringify([x, y])}`);
      assert.equal([x, y].filter((z) => !z.ok && z.code === "LAST_OWNER").length, 1, `round ${r}: ${JSON.stringify([x, y])}`);
      assert.equal(await owners(s), 1, `round ${r}: owner count`);
    }
  });

  await test("3. an Owner stepping down while a new Owner is promoted at the same time never leaves the Store without an Owner", async () => {
    for (let r = 0; r < 40; r++) {
      const s = await createStore(admin, `mr3-${run}-${r}`);
      stores.push(s);
      const p = await createMember(admin, { storeId: s, role: "owner", tag: "mr3-p" });
      const q = await createMember(admin, { storeId: s, role: "seller", tag: "mr3-q" });
      users.push(p, q);
      const [x, y] = await Promise.all([
        rpc(h0, p, UPD, [s, p, "seller", null]), // p steps down
        rpc(h1, p, UPD, [s, q, "owner", null]), // p promotes q
      ]);
      assert.ok(x.ok || x.code === "LAST_OWNER", `round ${r}: step-down ${JSON.stringify(x)}`);
      assert.ok(y.ok || y.code === "FORBIDDEN", `round ${r}: promote ${JSON.stringify(y)}`);
      assert.ok((await owners(s)) >= 1, `round ${r}: the Store lost its last Owner`);
    }
  });

  await test("4. a REPEATABLE READ session cannot remove an Owner (ISOLATION_UNSUPPORTED), nothing changes", async () => {
    const s = await createStore(admin, `mr4-${run}`);
    stores.push(s);
    const p = await createMember(admin, { storeId: s, role: "owner", tag: "mr4-p" });
    const q = await createMember(admin, { storeId: s, role: "owner", tag: "mr4-q" });
    users.push(p, q);
    await h0.c.query("begin isolation level repeatable read");
    await h0.c.query("set local role authenticated");
    await h0.c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: p, role: "authenticated" })]);
    let err;
    try {
      await h0.c.query(UPD, [s, q, "seller", null]);
    } catch (e) {
      err = e;
    }
    await h0.c.query("rollback");
    assert.ok(err && err.message === "ISOLATION_UNSUPPORTED", `got ${err && err.message}`);
    assert.equal(await owners(s), 2);
  });

  await test("5. direct SQL (no RPC): a second Owner removal waits for the first one and then gets LAST_OWNER", async () => {
    for (let r = 0; r < 20; r++) {
      const s = await createStore(admin, `mr5-${run}-${r}`);
      stores.push(s);
      const p = await createMember(admin, { storeId: s, role: "owner", tag: "mr5-p" });
      const q = await createMember(admin, { storeId: s, role: "owner", tag: "mr5-q" });
      users.push(p, q);
      const demote = "update public.store_members set role = 'seller' where store_id = $1 and user_id = $2";
      await h0.c.query("begin");
      await h1.c.query("begin");
      await h0.c.query(demote, [s, p]); // takes the per-Store lock inside the guard trigger, stays uncommitted
      let settled = false;
      const second = h1.c.query(demote, [s, q]).then(
        () => ({ ok: true }),
        (e) => ({ ok: false, code: e.message }),
      ).finally(() => { settled = true; });
      await new Promise((res) => setTimeout(res, 300));
      assert.equal(settled, false, `round ${r}: the second removal did not wait for the first (no per-Store lock)`);
      await h0.c.query("commit");
      const y = await second;
      await h1.c.query("rollback");
      assert.deepEqual(y, { ok: false, code: "LAST_OWNER" }, `round ${r}: ${JSON.stringify(y)}`);
      assert.equal(await owners(s), 1, `round ${r}: owner count`);
    }
  });

  await test("global: no idle transactions left, no deadlock or serialization failure was reported", async () => {
    const x = await one(
      "select (select count(*) from pg_stat_activity where state like 'idle in transaction%' and pid<>pg_backend_pid())::int as idle",
    );
    assert.equal(x.idle, 0);
  });
} finally {
  await Promise.allSettled(holders.map((h) => h.c.end()));
  await cleanupRun(admin, { storeIds: stores, userIds: users });
  await admin.end();
}

const failed = results.filter(([, ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} member-management concurrency tests passed`);
process.exit(failed ? 1 : 0);
