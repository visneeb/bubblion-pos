// LOCAL DEVELOPMENT ONLY. Creates (or finds) the dedicated test Owner m5-owner@example.com on the LOCAL Supabase
// stack, promotes exactly that one profile from seller to owner (legacy column, kept until M6F) and makes it an
// active OWNER MEMBER of one existing Store: since migration 604 the membership, not profiles.role, is what grants
// ownership. Never run this against Cloud or Production.
//
//   M5_OWNER_PASSWORD=<local-only password> node supabase/tests/provision-local-owner.mjs   (password needed only to create)
//   ... --store <store-uuid>   the Store to join (default: Comic Square, 2529147c-41d1-47e6-a5f9-2f9468254d81, from
//                              migration 20260101000600). The Store must already exist; it is never created here.
//                              An existing membership with another role or an inactive flag aborts: nothing is repaired.
//   node supabase/tests/provision-local-owner.mjs --deactivate     (safe removal: is_active = false)
//   node supabase/tests/provision-local-owner.mjs --hard-delete    (only when nothing references the account)
//
// The service-role key is read from the CLI at run time and kept in this process: it is never printed, written or
// sent to a browser. The password is read from the environment and is never printed or stored. An existing account
// keeps its password and every other attribute. Any unexpected state aborts; nothing is silently repaired.
import { execSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";

const EMAIL = "m5-owner@example.com";
const DISPLAY_NAME = "M5 Owner";

const fail = (msg) => {
  console.error(`ABORT: ${msg}`);
  process.exit(1);
};

// Comic Square: the fixed id created by migration 20260101000600 (M6A decision).
const COMIC_SQUARE_ID = "2529147c-41d1-47e6-a5f9-2f9468254d81";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const args = process.argv.slice(2);
let storeId = COMIC_SQUARE_ID;
const modes = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--store") {
    storeId = args[++i] ?? "";
    if (!UUID_RE.test(storeId)) fail("--store needs a store uuid");
  } else modes.push(args[i]);
}
const known = new Set(["--deactivate", "--hard-delete"]);
if (modes.some((m) => !known.has(m)) || modes.length > 1)
  fail("usage: [--store <uuid>] [--deactivate | --hard-delete]");
const mode = modes[0] ?? "provision";

// Local credentials come from the CLI. An API_URL / DB_URL in the environment overrides them (used only to prove the
// guard below refuses non-local targets); the guard applies to whatever ends up being used.
const cli = Object.fromEntries(
  execSync("npx --no-install supabase status -o env", {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  })
    .split(/\r?\n/)
    .map((l) => l.match(/^([A-Z0-9_]+)="?(.*?)"?$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);
const API_URL = process.env.API_URL ?? cli.API_URL;
const DB_URL = process.env.DB_URL ?? cli.DB_URL;
const SERVICE_ROLE_KEY = cli.SERVICE_ROLE_KEY;
if (!API_URL || !DB_URL || !SERVICE_ROLE_KEY)
  fail("could not read the local Supabase environment (is the local stack running?)");

const isLocalHost = (u) => {
  try {
    return ["127.0.0.1", "localhost"].includes(new URL(u).hostname);
  } catch {
    return false;
  }
};
if (!isLocalHost(API_URL) || !isLocalHost(DB_URL))
  fail("refusing to run: the API and database URLs must both be local (127.0.0.1 or localhost)");

// Only needed to create the account; an existing account keeps its password, so re-runs do not need one.
const password = process.env.M5_OWNER_PASSWORD;

const admin = createClient(API_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const db = new pg.Client({ connectionString: DB_URL });
await db.connect();

async function findAccount() {
  const users = (await db.query("select id from auth.users where lower(email) = $1", [EMAIL])).rows;
  if (users.length > 1) fail(`${users.length} auth users match ${EMAIL}`);
  if (users.length === 0) return null;
  const id = users[0].id;
  const profiles = (await db.query("select id, role, is_active from public.profiles where id = $1", [id])).rows;
  if (profiles.length !== 1) fail(`auth user ${id} has ${profiles.length} profile rows (expected 1)`);
  return { id, ...profiles[0] };
}

/** The Owner membership: created when absent, left alone when already exactly owner + active, otherwise abort. */
async function ensureOwnerMembership(userId) {
  const store = (await db.query("select id, name, is_active from public.stores where id = $1", [storeId])).rows;
  if (store.length !== 1) fail(`store ${storeId} does not exist (this script never creates a store)`);
  if (!store[0].is_active) fail(`store ${storeId} is not active`);
  const cur = (
    await db.query("select role, is_active from public.store_members where store_id = $1 and user_id = $2", [storeId, userId])
  ).rows;
  if (cur.length === 0) {
    const r = await db.query(
      "insert into public.store_members (store_id, user_id, role, is_active) values ($1, $2, 'owner', true) on conflict (store_id, user_id) do nothing returning user_id",
      [storeId, userId],
    );
    if (r.rowCount === 1) return console.log(`added as owner of "${store[0].name}"`);
    // lost a race with another run: re-read below
  }
  const now = (
    await db.query("select role, is_active from public.store_members where store_id = $1 and user_id = $2", [storeId, userId])
  ).rows[0];
  if (!now || now.role !== "owner" || !now.is_active)
    fail(`existing membership is role=${now?.role} is_active=${now?.is_active}, not owner/active; not repairing it`);
  console.log(`already an active owner of "${store[0].name}": nothing to change`);
}

const report = (a) => console.log(`${EMAIL}  id=${a.id}  role=${a.role}  is_active=${a.is_active}`);

try {
  if (mode === "provision") {
    let acct = await findAccount();
    if (!acct) {
      if (!password || password.length < 8)
        fail("creating the account needs M5_OWNER_PASSWORD (at least 8 characters) in the environment");
      const { error } = await admin.auth.admin.createUser({
        email: EMAIL,
        password,
        email_confirm: true,
        user_metadata: { display_name: DISPLAY_NAME },
      });
      if (error) fail(`could not create the Auth user: ${error.status ?? ""} ${error.code ?? "error"}`);
      acct = await findAccount();
      if (!acct) fail("the Auth user was created but its profile is missing (trigger did not run)");
      console.log("created the Auth user");
    } else {
      console.log("account already exists: password and Auth attributes left untouched");
    }

    if (acct.role === "owner" && acct.is_active) {
      console.log("already an active owner: nothing to change");
    } else if (acct.role === "seller" && acct.is_active) {
      const r = await db.query(
        "update public.profiles set role = 'owner' where id = $1 and role = 'seller' and is_active returning id",
        [acct.id],
      );
      if (r.rowCount !== 1) fail(`promotion affected ${r.rowCount} rows (expected exactly 1)`);
      console.log("promoted to owner");
    } else {
      fail(`unexpected state (role=${acct.role}, is_active=${acct.is_active}); not repairing it`);
    }
    await ensureOwnerMembership(acct.id);
    const final = await findAccount();
    if (final?.role !== "owner" || !final.is_active) fail("verification failed after provisioning");
    report(final);
  } else if (mode === "--deactivate") {
    const acct = await findAccount();
    if (!acct) fail(`${EMAIL} does not exist`);
    if (!acct.is_active) {
      console.log("already inactive: nothing to change");
    } else {
      const r = await db.query("update public.profiles set is_active = false where id = $1 and is_active returning id", [acct.id]);
      if (r.rowCount !== 1) fail(`deactivation affected ${r.rowCount} rows (expected exactly 1)`);
      console.log("deactivated");
    }
    report(await findAccount());
  } else {
    // --hard-delete: every foreign key that points at this profile or auth user (outside GoTrue's own schema) must be empty.
    const acct = await findAccount();
    if (!acct) fail(`${EMAIL} does not exist`);
    const fks = (
      await db.query(`
        select c.conrelid::regclass::text as tbl, a.attname as col, c.confrelid::regclass::text as target
          from pg_constraint c
          join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
         where c.contype = 'f' and array_length(c.conkey, 1) = 1
           and c.confrelid in ('public.profiles'::regclass, 'auth.users'::regclass)
           and c.conrelid::regclass::text not like 'auth.%'
           and c.conrelid <> 'public.profiles'::regclass`)
    ).rows;
    const refs = [];
    for (const f of fks) {
      // identifiers come from the catalog (regclass text is already quoted); the value is a parameter
      const n = (await db.query(`select count(*)::int as n from ${f.tbl} where "${f.col}" = $1`, [acct.id])).rows[0].n;
      if (n > 0) refs.push(`${f.tbl}.${f.col}=${n}`);
    }
    if (refs.length > 0)
      fail(`refusing to hard-delete: still referenced by ${refs.join(", ")} (a Store membership counts). Use --deactivate.`);
    await db.query("delete from public.profiles where id = $1", [acct.id]);
    const { error } = await admin.auth.admin.deleteUser(acct.id);
    if (error) fail(`profile removed but the Auth user could not be deleted: ${error.code ?? "error"}`);
    console.log("hard-deleted (nothing referenced it)");
  }
} finally {
  await db.end();
}
