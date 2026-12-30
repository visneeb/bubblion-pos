// LOCAL DEVELOPMENT ONLY. Applies a REVIEWED membership mapping to the legacy store "Comic Square" on the LOCAL stack.
//
//   node supabase/tests/comic-square-members.mjs --mapping <file>            dry run (default): prints the plan, writes nothing
//   node supabase/tests/comic-square-members.mjs --mapping <file> --apply    writes store_members rows in ONE transaction
//
// The mapping file lives OUTSIDE the repository (the script refuses a path inside it). Shape:
//   { "storeId": "2529147c-41d1-47e6-a5f9-2f9468254d81",
//     "members": [ { "email": "a@example.com", "role": "owner" | "seller", "active": true | false } ] }
//
// Never touches profiles (role / is_active stay as they are), never creates accounts or credentials. Accounts are
// matched by exact (case-insensitive) email; a missing or ambiguous account aborts. Idempotent: re-running an applied
// mapping reports NOOP. The database URL comes from the CLI at run time and is never printed.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const STORE_ID = "2529147c-41d1-47e6-a5f9-2f9468254d81"; // Comic Square (M6A, user-approved)
// An account that must only ever hold an INACTIVE membership (historical actor, no store access).
const INACTIVE_ONLY = new Set(["m3-inactive@example.com"]);

const fail = (msg) => {
  console.error(`ABORT: ${msg}`);
  process.exit(1);
};

const args = process.argv.slice(2);
const mappingIdx = args.indexOf("--mapping");
const apply = args.includes("--apply");
const known = new Set(["--mapping", "--apply"]);
const mappingPath = mappingIdx >= 0 ? args[mappingIdx + 1] : undefined;
if (!mappingPath || args.some((a, i) => a.startsWith("--") && !known.has(a)) || args.length !== (apply ? 3 : 2))
  fail("usage: --mapping <file outside the repo> [--apply]");

// ---- the mapping file must be outside the repository ----
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const resolved = path.resolve(mappingPath);
const rel = path.relative(repoRoot, resolved);
if (!rel.startsWith("..") && !path.isAbsolute(rel)) fail("the mapping file must be stored outside the repository");

let mapping;
try {
  mapping = JSON.parse(readFileSync(resolved, "utf8"));
} catch {
  fail("could not read the mapping file as JSON");
}
if (mapping.storeId !== STORE_ID) fail("storeId in the mapping is not the approved Comic Square id");
if (!Array.isArray(mapping.members) || mapping.members.length === 0) fail("members must be a non-empty array");
const seen = new Set();
for (const m of mapping.members) {
  const keys = Object.keys(m).sort().join(",");
  if (keys !== "active,email,role") fail("each member needs exactly: email, role, active");
  if (typeof m.email !== "string" || !m.email.includes("@")) fail("invalid email in the mapping");
  if (!["owner", "seller"].includes(m.role)) fail(`invalid role for ${m.email}`);
  if (typeof m.active !== "boolean") fail(`active must be true or false for ${m.email}`);
  m.email = m.email.trim().toLowerCase();
  if (seen.has(m.email)) fail(`duplicate entry for ${m.email}`);
  seen.add(m.email);
  if (INACTIVE_ONLY.has(m.email) && m.active) fail(`${m.email} must only ever have an inactive membership`);
}

// ---- local-only guard ----
const cli = Object.fromEntries(
  execSync("npx --no-install supabase status -o env", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
    .split(/\r?\n/)
    .map((l) => l.match(/^([A-Z0-9_]+)="?(.*?)"?$/))
    .filter(Boolean)
    .map((m) => [m[1], m[2]]),
);
const API_URL = process.env.API_URL ?? cli.API_URL;
const DB_URL = process.env.DB_URL ?? cli.DB_URL;
if (!API_URL || !DB_URL) fail("could not read the local Supabase environment (is the local stack running?)");
const isLocalHost = (u) => {
  try {
    return ["127.0.0.1", "localhost"].includes(new URL(u).hostname);
  } catch {
    return false;
  }
};
if (!isLocalHost(API_URL) || !isLocalHost(DB_URL))
  fail("refusing to run: the API and database URLs must both be local (127.0.0.1 or localhost)");
const target = `${new URL(DB_URL).hostname}:${new URL(DB_URL).port}`;

const db = new pg.Client({ connectionString: DB_URL });
await db.connect();
try {
  console.log(`target: local database ${target}  mode: ${apply ? "APPLY" : "dry-run"}`);

  const stores = (await db.query("select id, name, is_active from public.stores")).rows;
  if (stores.length !== 1 || stores[0].id !== STORE_ID) fail("expected exactly one store, Comic Square, with the approved id");
  console.log(`store: ${stores[0].name} (active=${stores[0].is_active})`);

  // resolve accounts: exact email, exactly one auth user and one profile
  const plan = [];
  for (const m of mapping.members) {
    const users = (await db.query("select id from auth.users where lower(email) = $1", [m.email])).rows;
    if (users.length === 0) fail(`no account for ${m.email}`);
    if (users.length > 1) fail(`${users.length} accounts match ${m.email}`);
    const uid = users[0].id;
    const prof = (await db.query("select role, is_active from public.profiles where id = $1", [uid])).rows;
    if (prof.length !== 1) fail(`${m.email} has ${prof.length} profile rows (expected 1)`);
    const cur = (await db.query("select role, is_active from public.store_members where store_id = $1 and user_id = $2", [STORE_ID, uid])).rows[0];
    const action = !cur ? "CREATE" : cur.role === m.role && cur.is_active === m.active ? "NOOP" : "UPDATE";
    plan.push({ ...m, uid, action, profile: prof[0] });
  }

  // the store must end up with at least one active owner (counting memberships that are not in the mapping too)
  const others = (
    await db.query(
      "select count(*)::int as n from public.store_members where store_id = $1 and role = 'owner' and is_active and user_id <> all($2::uuid[])",
      [STORE_ID, plan.map((p) => p.uid)],
    )
  ).rows[0].n;
  const owners = others + plan.filter((p) => p.role === "owner" && p.active).length;
  if (owners < 1) fail("the resulting store would have no active owner");

  console.log("planned operations:");
  for (const p of plan)
    console.log(
      `  ${p.action.padEnd(6)} ${p.email}  role=${p.role}  active=${p.active}   (profile unchanged: role=${p.profile.role}, is_active=${p.profile.is_active})`,
    );
  console.log(`resulting active owners: ${owners}`);

  if (!apply) {
    console.log("dry-run only: nothing was written. Re-run with --apply after explicit authorization.");
  } else {
    await db.query("begin");
    const before = (await db.query("select md5(coalesce(string_agg(to_jsonb(p)::text, '~' order by id), '')) h from public.profiles p")).rows[0].h;
    let written = 0;
    for (const p of plan) {
      if (p.action === "NOOP") continue;
      const r = await db.query(
        `insert into public.store_members (store_id, user_id, role, is_active) values ($1, $2, $3, $4)
         on conflict (store_id, user_id) do update set role = excluded.role, is_active = excluded.is_active, updated_at = now()`,
        [STORE_ID, p.uid, p.role, p.active],
      );
      written += r.rowCount ?? 0;
    }
    const after = (await db.query("select md5(coalesce(string_agg(to_jsonb(p)::text, '~' order by id), '')) h from public.profiles p")).rows[0].h;
    const active = (await db.query("select count(*)::int n from public.store_members where store_id = $1 and role = 'owner' and is_active", [STORE_ID])).rows[0].n;
    if (before !== after) {
      await db.query("rollback");
      fail("profiles changed unexpectedly; rolled back");
    }
    if (active < 1) {
      await db.query("rollback");
      fail("no active owner after applying; rolled back");
    }
    await db.query("commit");
    console.log(`applied: ${written} row(s) written; profiles unchanged; active owners: ${active}`);
  }
} finally {
  await db.end();
}
