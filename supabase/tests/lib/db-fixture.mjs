// Shared helpers for the database concurrency scripts. LOCAL, DISPOSABLE databases only.
//
// Safety: DB_URL must be given explicitly (there is no default, so a script can never fall back to the dev
// database). The URL must be local (parsed hostname), AND the database it really connects to must be a
// disposable one: its name starts with "m6" and is not "postgres". The identity is read from the server
// (current_database()), not from the URL text. Error messages never print the URL.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { assertLocalUrl } from "./local-guard.mjs";

const DISPOSABLE = /^m6[a-z0-9_]*$/;

/** Connects an admin session after verifying the target. Returns { url, connect, admin, dbName }. */
export async function openDisposableDb() {
  const url = process.env.DB_URL;
  if (!url)
    throw new Error(
      "Refusing to run: DB_URL is required (a disposable local database, e.g. m6c3_race). There is no default.",
    );
  assertLocalUrl(url, "database URL");
  const connect = async () => {
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    return c;
  };
  const admin = await connect();
  const { db, port } = (
    await admin.query(
      "select current_database() as db, inet_server_port() as port",
    )
  ).rows[0];
  if (db === "postgres" || !DISPOSABLE.test(db)) {
    await admin.end();
    throw new Error(
      `Refusing to run: connected database "${db}" is not a disposable test database (name must match ${DISPOSABLE}, never "postgres")`,
    );
  }
  return { url, connect, admin, dbName: db, port };
}

/** A fresh Store (never Comic Square) for one script run. */
export async function createStore(admin, name) {
  const id = randomUUID();
  await admin.query("insert into public.stores (id, name) values ($1, $2)", [id, name]);
  return id;
}

/** An auth user (its profile comes from the signup trigger) with an active membership in `storeId`. */
export async function createMember(admin, { storeId, role = "seller", tag }) {
  const id = randomUUID();
  await admin.query("insert into auth.users (id, email) values ($1, $2)", [id, `${tag}-${id}@t.test`]);
  if (storeId)
    await admin.query(
      "insert into public.store_members (store_id, user_id, role) values ($1, $2, $3)",
      [storeId, id, role],
    );
  return id;
}

/**
 * Removes ONLY rows belonging to the given Stores / users created by this run, children first
 * (the foreign keys are ON DELETE RESTRICT). Never touches another Store.
 */
export async function cleanupRun(admin, { storeIds, userIds }) {
  // Tombstones are immutable by trigger (even for superusers); this disposable-DB cleanup skips triggers for that one delete.
  await admin.query("set session_replication_role = replica");
  await admin.query("delete from public.discarded_attempts where store_id = any($1)", [storeIds]);
  await admin.query("set session_replication_role = origin");
  await admin.query("delete from public.checkout_attempts where store_id = any($1) or seller_id = any($2)", [storeIds, userIds]);
  for (const sql of [
    "delete from public.stock_movements where store_id = any($1)",
    "delete from public.order_items where store_id = any($1)",
    "delete from public.orders where store_id = any($1)",
    "delete from public.product_variants where store_id = any($1)",
    "delete from public.products where store_id = any($1)",
    "delete from public.categories where store_id = any($1)",
    "delete from public.settings where store_id = any($1)",
  ])
    await admin.query(sql, [storeIds]);
  // 610: keep_last_owner refuses removing a Store's last Owner; this disposable-DB cleanup skips triggers for the membership deletes only (same as the tombstone delete above).
  await admin.query("set session_replication_role = replica");
  await admin.query("delete from public.store_members where store_id = any($1)", [storeIds]);
  await admin.query("delete from public.store_members where user_id = any($1)", [userIds]);
  await admin.query("set session_replication_role = origin");
  await admin.query("delete from public.stores where id = any($1)", [storeIds]);
  await admin.query("delete from public.stock_movements where performed_by = any($1)", [userIds]);
  await admin.query("delete from public.profiles where id = any($1)", [userIds]);
  await admin.query("delete from auth.users where id = any($1)", [userIds]);
}

/** One transaction as `uid` (authenticated role + JWT claims), exactly like a signed-in client. */
export async function begin(client, uid) {
  await client.query("begin");
  await client.query("set local role authenticated");
  await client.query("select set_config('request.jwt.claims', $1, true)", [
    JSON.stringify({ sub: uid, role: "authenticated" }),
  ]);
}

// ---- retries ---------------------------------------------------------------------------------------------------

/** Only these two are transient: serialization failure and deadlock. Everything else is permanent. */
export const RETRYABLE_SQLSTATES = new Set(["40001", "40P01"]);
export const isRetryable = (e) => RETRYABLE_SQLSTATES.has(e?.code);

/** A PostgreSQL error carries a 5-character SQLSTATE; anything else (reset, timeout) means the outcome is unknown. */
export const hasSqlstate = (e) => typeof e?.code === "string" && /^[0-9A-Z]{5}$/.test(e.code);

export const retryStats = { "40001": 0, "40P01": 0, exhausted: [] };

export class RetriesExhausted extends Error {
  constructor(op, sqlstate, attempts) {
    super(`retries exhausted: operation=${op} sqlstate=${sqlstate} attempts=${attempts}`);
    this.sqlstate = sqlstate;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs `fn` again only for 40001 / 40P01, with bounded exponential backoff and jitter. Any other error is
 * thrown at once. `fn` must be safe to repeat with the SAME inputs (e.g. the same idempotency key).
 */
export async function withRetry(op, fn, { attempts = 5, baseMs = 20 } = {}) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (!isRetryable(e)) throw e;
      retryStats[e.code]++;
      if (i >= attempts) {
        retryStats.exhausted.push(`${op}:${e.code}`);
        throw new RetriesExhausted(op, e.code, i);
      }
      await sleep(baseMs * 2 ** (i - 1) + Math.floor(Math.random() * baseMs));
    }
  }
}

/**
 * One checkout, with ONE idempotency key for every attempt.
 *  - 40001 / 40P01: rolled back, retried with the same key (bounded).
 *  - a business error (OUT_OF_STOCK, VALIDATION, ...): returned, never retried.
 *  - a lost connection: the outcome is uncertain, so read the order back BY THE SAME KEY (as admin) before doing
 *    anything else; only if it does not exist is the same key sent again on a fresh connection.
 * `holder` is { c: pg.Client }; a replaced connection is stored back into it.
 */
export async function checkoutOnce({ holder, reconnect, admin, uid, storeId, items, price, key = randomUUID(), op = "checkout" }) {
  const SQL =
    "select public.checkout($1::uuid, $2::uuid, $3::jsonb, 'promptpay_qr', null, $4::bigint) as r";
  let uncertainRetries = 0;
  for (;;) {
    try {
      return await withRetry(op, async () => {
        await begin(holder.c, uid);
        try {
          // 609: the key is registered first (same transaction here; attempt-race.mjs uses the real two-step flow)
          await holder.c.query("select public.begin_checkout_attempt($1::uuid, $2::uuid)", [storeId, key]);
          const { rows } = await holder.c.query(SQL, [storeId, key, items, price]);
          await holder.c.query("commit");
          return { ok: true, replayed: rows[0].r.replayed, key };
        } catch (e) {
          try {
            await holder.c.query("rollback");
          } catch {
            // connection already gone: handled below as an uncertain outcome
          }
          if (isRetryable(e)) throw e;
          if (hasSqlstate(e) || e.message === "VALIDATION" || /^[A-Z_]+$/.test(e.message ?? ""))
            return { ok: false, code: e.message, sqlstate: e.code, key };
          throw Object.assign(new Error("connection lost"), { uncertain: true, cause: e });
        }
      });
    } catch (e) {
      if (!e.uncertain) throw e;
      // Uncertain: did the order commit? Ask by the original key. Never mint a new key.
      const found = await admin.query("select id from public.orders where client_request_id = $1", [key]);
      if (found.rowCount > 0) return { ok: true, replayed: false, key, readBack: true };
      if (++uncertainRetries > 3) throw new Error(`checkout outcome still uncertain after reconnects (key=${key})`);
      try {
        await holder.c.end();
      } catch {
        // already closed
      }
      holder.c = await reconnect();
    }
  }
}
