// Rollback lock race (M6C-9, P3-1): the 608 / 609 rollbacks check "no tombstone / no open registration" and then DROP the table.
// Without a lock first, a discard that commits between the check and the DROP would be lost. This test (a) checks that each rollback
// file takes its ACCESS EXCLUSIVE lock BEFORE the check (structural), and (b) runs the file's OWN lock statement on a real connection
// to show the two interleavings with a concurrent discard / registration (deterministic). It never runs a rollback and never drops anything.
// DISPOSABLE local database only (explicit DB_URL). Needs migration 609.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { begin, cleanupRun, createMember, createStore, openDisposableDb } from "../lib/db-fixture.mjs";

const { connect, admin, dbName } = await openDisposableDb();
console.log(`target: disposable database ${dbName}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const state = (p, ms = 400) => Promise.race([p.then(() => "settled", () => "settled"), sleep(ms).then(() => "pending")]);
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
const dir = new URL("../../rollback/", import.meta.url);
const files = {
  608: readFileSync(new URL("20260101000608_checkout_attempt_discard.down.sql", dir), "utf8"),
  609: readFileSync(new URL("20260101000609_attempt_registration_storage_archive.down.sql", dir), "utf8"),
};
const lockOf = (sql) => sql.match(/^\s*lock table [^;]+;/im)?.[0].trim();
const checkOf = { 608: "exists (select 1 from public.discarded_attempts)", 609: "exists (select 1 from public.checkout_attempts a" };

const conns = [];
let S, u;
try {
  for (let i = 0; i < 3; i++) conns.push(await connect());
  const [r, d, extra] = conns;
  S = await createStore(admin, `rr-${randomUUID().slice(0, 8)}`);
  u = await createMember(admin, { storeId: S, tag: "rr" });

  for (const n of [608, 609]) {
    await test(`${n} rollback: the ACCESS EXCLUSIVE lock statement exists, comes before the safety check, and the file says it must run as one transaction`, () => {
      const sql = files[n];
      const lock = lockOf(sql);
      assert.ok(lock && /access exclusive/i.test(lock), "no lock table ... access exclusive");
      assert.ok(sql.indexOf(lock) < sql.indexOf(checkOf[n]), "the check comes before the lock");
      assert.match(sql, /psql -1/);
      assert.ok(!/cascade/i.test(sql.replace(/--.*$/gm, "")), "CASCADE used");
    });
  }

  const lock = lockOf(files[609]); // locks both tables (a superset of the 608 statement)
  await test("a discard that arrives while the rollback holds its lock waits, and commits only after the rollback transaction ends", async () => {
    const key = randomUUID();
    await begin(d, u);
    await d.query("select public.begin_checkout_attempt($1,$2)", [S, key]);
    await d.query("commit");
    await r.query("begin");
    await r.query(lock);
    await begin(d, u);
    const pending = d.query("select public.discard_checkout_attempt($1,$2) as r", [S, key]);
    assert.equal(await state(pending), "pending", "the discard did not wait for the rollback's lock");
    const seen = (await r.query("select count(*)::int n from public.discarded_attempts where client_request_id=$1", [key])).rows[0].n;
    assert.equal(seen, 0); // the rollback's check sees an empty table AND nobody can add to it until it ends
    await r.query("rollback"); // the rollback transaction ends (here: without dropping anything)
    assert.equal((await pending).rows[0].r.status, "discarded");
    await d.query("commit");
    assert.equal((await admin.query("select count(*)::int n from public.discarded_attempts where client_request_id=$1", [key])).rows[0].n, 1);
  });

  await test("a discard in flight when the rollback starts: the lock waits for it, so the check SEES the tombstone and would refuse", async () => {
    const key = randomUUID();
    await begin(d, u);
    await d.query("select public.begin_checkout_attempt($1,$2)", [S, key]);
    await d.query("commit");
    await begin(d, u);
    await d.query("select public.discard_checkout_attempt($1,$2)", [S, key]); // tombstone inserted, uncommitted
    await r.query("begin");
    const locking = r.query(lock);
    assert.equal(await state(locking), "pending", "the rollback's lock did not wait for the in-flight discard");
    await d.query("commit");
    await locking;
    const n = (await r.query("select count(*)::int n from public.discarded_attempts")).rows[0].n;
    assert.ok(n >= 1, "the check could not see the committed tombstone");
    await r.query("rollback");
  });

  await test("an open registration in flight when the 609 rollback starts is seen by its check", async () => {
    const key = randomUUID();
    await begin(d, u);
    await d.query("select public.begin_checkout_attempt($1,$2)", [S, key]); // registered, uncommitted
    await r.query("begin");
    const locking = r.query(lock);
    assert.equal(await state(locking), "pending");
    await d.query("commit");
    await locking;
    const open = (
      await r.query(`select count(*)::int n from public.checkout_attempts a
        where a.client_request_id=$1 and not exists (select 1 from public.orders o where o.client_request_id=a.client_request_id)
          and not exists (select 1 from public.discarded_attempts t where t.client_request_id=a.client_request_id)`, [key])
    ).rows[0].n;
    assert.equal(open, 1);
    await r.query("rollback");
  });
  void extra;
} finally {
  for (const c of conns) {
    try {
      await c.query("rollback");
    } catch {
      // already closed
    }
    await c.end().catch(() => {});
  }
  if (S) await cleanupRun(admin, { storeIds: [S], userIds: u ? [u] : [] });
  await admin.end();
}
const failed = results.filter((x) => !x).length;
console.log(`\n${results.length - failed}/${results.length} rollback-lock tests passed`);
process.exit(failed ? 1 : 0);
