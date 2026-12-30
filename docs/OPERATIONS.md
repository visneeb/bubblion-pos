# Operations: owner bootstrap and Cloud deployment checklist

Status: **prepared, not executed.** Nothing has been pushed to Supabase Cloud.

Two environments, never mixed:

| | Local (dev/test only) | Cloud (production) |
|---|---|---|
| DB / Auth / Realtime | Supabase CLI stack (Docker) | Supabase Cloud project |
| Data | `supabase/seed.sql`, test users | Real data only |
| Config source | `supabase/config.jsonc` | Cloud Dashboard (config is **not** applied by `db push`) |

---

## 1. Owner bootstrap

Why it works this way: `authenticated` has no INSERT on `public.profiles` and no UPDATE on `role` / `is_active`. `profiles` RLS lets a seller edit only their own `display_name`. So no client call can create or promote anyone. Only the `postgres` role (Dashboard SQL Editor) can promote. This is verified by `supabase/tests/database/02_rpcs_security.test.sql`.

Steps (Cloud, after migrations are applied and sign-up is verified disabled, see §2):

1. Dashboard → Authentication → Users → **Add user** → *Create new user*. Enter the owner email and a strong password, tick **Auto Confirm User**. Optional user metadata: `{"display_name": "Owner"}`.
2. The `on_auth_user_created` trigger (`handle_new_user`) creates an active **seller** profile automatically.
3. Dashboard → SQL Editor, run (replace the email):

   ```sql
   update public.profiles
      set role = 'owner'
    where id = (select id from auth.users where email = 'owner@example.com');
   ```

   Expect `UPDATE 1`. If it says `UPDATE 0`, the email is wrong: do not retry blindly.
4. Verify:

   ```sql
   select p.id, u.email, p.role, p.is_active
     from public.profiles p join auth.users u on u.id = p.id
    order by p.created_at;
   ```

   Exactly one `owner`, `is_active = true`.
5. Create each seller the same way (steps 1–2). No promotion needed; they stay `seller`.

Deactivate a seller (or owner): `update public.profiles set is_active = false where id = '<uuid>';`. Every policy and RPC checks `is_active` live, so access stops immediately even though the JWT stays valid until it expires. Reactivation is the same statement with `true`. There is no UI for this yet.

Local dev equivalent: `supabase db reset` applies migrations + `seed.sql`. Never run `seed.sql` against Cloud.

---

## 2. Cloud deployment checklist (DO NOT RUN until approved)

Work top to bottom; tick as you go.

### A. Project
- [ ] Create the Cloud project (choose the region closest to the booth; Singapore for Thailand). Save the DB password in a password manager, not in the repo.
- [ ] Note the project ref, API URL and **anon** key (Settings → API). The `service_role` key is never copied into the app, `.env` files, or Vercel.

### B. Link the CLI
- [ ] `npx supabase login`
- [ ] `npx supabase link --project-ref <ref>`

### C. Lock down Auth **before** any user exists
`db push` does not apply `config.jsonc` to Cloud. Set these in the Dashboard (Authentication → Sign In / Providers):
- [ ] **Allow new users to sign up: OFF**
- [ ] **Allow anonymous sign-ins: OFF**
- [ ] Email provider on; confirm-email setting decided (invited users are created with Auto Confirm).
- [ ] Other providers (phone, OAuth) off.
- [ ] Site URL = production URL; redirect URLs limited to it.

### D. Verify sign-up is rejected (before creating the owner)
```bash
curl -s -w "\nHTTP %{http_code}\n" -X POST "https://<ref>.supabase.co/auth/v1/signup" \
  -H "apikey: <anon key>" -H "Content-Type: application/json" \
  -d '{"email":"probe@example.test","password":"Probe-pass-123"}'
```
Expected: HTTP 422, `signup_disabled`. If it returns 200, **stop**, fix §C, then delete the probe user and its profile in the Dashboard. Also try `POST /auth/v1/signup` with empty body `{}` (anonymous) and expect rejection.

Local note (learned in this review): editing `config.jsonc` has no effect on a running local stack. Run `supabase stop && supabase start`, then re-probe. Local probe result after restart: 422 `signup_disabled`.

### E. Migrations
- [ ] `npx supabase db push --dry-run` and read the list: exactly `20260101000000_schema_rls.sql`, `20260101000100_rpcs.sql`, `20260101000200_catalog_integrity.sql` and `20260101000300_product_images.sql`.
- [ ] `npx supabase db push`
- [ ] `seed.sql` is **not** pushed and must not be run on Cloud (it holds local sample data).
- [ ] Verify in SQL Editor: all public tables have RLS on (`select relname, relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and relkind='r';`), bucket `store-assets` exists and is private, `select * from pg_publication_tables where pubname='supabase_realtime';` lists only `categories`, `products`, `product_variants`.

### F. Owner
- [ ] Create and promote the owner exactly as §1. Verify with the select.
- [ ] Create seller accounts.

### G. Production data initialization (real data only)
`settings` gets its single row from the migration. Everything else is entered through the app/RPCs as the owner:
- [ ] Set PromptPay ID / upload the QR image (owner only).
- [ ] Create categories and products with `create_product` (via the app). Do not copy local rows.
- [ ] Opening stock: set through `adjust_stock` (mode `set`, reason e.g. "opening stock") so the movement history is correct.

### H. Frontend env vars (Vercel, Production scope)
- [ ] `VITE_SUPABASE_URL` = Cloud URL
- [ ] `VITE_SUPABASE_PUBLISHABLE_KEY` = Cloud anon key
- [ ] Nothing else Supabase-related. No service-role key, no DB password, no `DB_URL`.
- [ ] Preview/dev scopes point at local or a separate non-production project, never at production data.
- [ ] `.env*` stay git-ignored.

### I. Post-deploy smoke tests (run against Cloud, with the real owner and one test seller you then deactivate)
1. Anon key, no session: `GET /rest/v1/products` returns no rows / 401; `POST /rest/v1/rpc/checkout` rejected.
2. Seller signs in. Can read products, run `preview_checkout`, `checkout`, `cancel_order`, `adjust_stock`.
3. Seller direct `PATCH /rest/v1/product_variants` setting `stock` → rejected. Seller `PATCH /rest/v1/settings` → no effect/rejected. Seller `PATCH profiles` `role` → rejected.
4. Owner updates settings and uploads the QR; seller can read the QR but cannot upload.
5. Checkout with QR: one order, items, one sale movement, stock decreased. Replay the same `client_request_id` → `replayed = true`, no second deduction.
6. Cancel with reason → stock restored once; cancel again → rejected.
7. Deactivate the test seller → all of the above return `FORBIDDEN`.
8. Realtime: change a variant stock in one session; another session sees it.
9. Reconcile or delete test orders: they are real rows in production. Prefer a cancelled order with a clear reason, then note it, since `delete` is not granted. (Or run smoke tests on a staging project first; see risk R8 in SECURITY-REVIEW.)

### J. Rollback
- Migrations are forward-only. Before the first real sale, a bad migration can be undone by resetting the Cloud database from Dashboard (Settings → Database) and re-pushing. After real data exists, write a new corrective migration; never edit applied migrations.
- Enable backups appropriate to the plan; note that free-tier projects have no point-in-time recovery.

---

## 3. Local commands (dev/test only)

```bash
npx --no-install supabase start
npx --no-install supabase db reset      # migrations + seed.sql
npx --no-install supabase test db       # pgTAP (910 assertions in 17 files at 610; run right after db reset and BEFORE seeding users: 01 counts all profiles and fails with any seeded account)
DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/m6c3_race npm run db:test:concurrency   # checkout, catalog and cross-Store races on real separate connections; DISPOSABLE db only, DB_URL is mandatory (no default)
npm run db:test:storage                 # NOT part of the routine: writes to the stack's Storage and database (see 'M6C-3 test infrastructure' below)
npm run check                           # lint, typecheck, vitest, build
npm run verify:signup                   # signup + anonymous probe; reads .env.local ONLY (local stack)
```

`.env.local` (gitignored) holds the local `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY` and overrides `.env` in Vite dev. `verify:signup` POSTs a real signup request: run it only against a project you intend to probe. If it ever reports signup open, it may have created a user; delete that user in the Dashboard.

**Troubleshooting: Vitest says "no tests" / `Cannot read properties of undefined (reading 'config')` for every file.** Your shell's cwd has a lower-case drive letter (`d:\\...`). Run `cd D:/path/to/POS` (any explicit cd) and re-run. Seen in VS Code terminals and the Claude Code shell.

**Build guard. `npm run build` (and Vercel) abort with `Build aborted: missing or invalid env var(s): <NAMES>` when `VITE_SUPABASE_URL` or `VITE_SUPABASE_PUBLISHABLE_KEY` is absent or invalid. Messages list variable names only. `.env.local` overrides `.env`, so a local build embeds the local stack; never deploy a locally built `dist/`.

**Local Owner for UI testing.** Create the user with the local admin API (local service key from `supabase status`, shell only), then promote with `docker exec supabase_db_POS psql -U postgres -c "update public.profiles set role='owner' where id=(select id from auth.users where email='<email>')"` (same as §1 step 3). Local test accounts: `m2-owner@`, `m2-seller@`, `m2-inactive@example.com`; M3 browser tests used `m3-owner@`, `m3-seller@`, `m3-seller2@`, `m3-inactive@example.com` (password `Passw0rd!test`, local only, recreated after every `db reset`).

**Local M5 Owner account (`m5-owner@example.com`, strictly local).** The seeded `m3-owner` ("Owner Hana") is a seller, so M5 needs a real owner. `supabase/tests/provision-local-owner.mjs` creates one dedicated account and promotes only that account. **Local development and testing only: never run it against Cloud or Production** (it refuses any non-local API or database URL, and it needs the local service-role key, which must never leave your shell).

- *Prerequisites:* local stack running (`npx supabase start`), migrations applied, `npm install` done. The script reads the local API URL, service-role key and DB URL from `npx supabase status -o env` at run time; nothing is printed or stored.
- *Password:* it must be unique, local-only (not used for anything else) and at least 8 characters. It is needed **only to create** the account; re-running against an existing account needs none and never changes the stored password. It lives only in an environment variable for the current shell session. **Never commit it, log it, put it in `.env`, a `VITE_*` variable, a script or any project file, and never save it to a plaintext file.** The script never generates, prints or stores a password. PowerShell (prompts without echo, nothing lands in history):

  ```powershell
  $sec = Read-Host "M5 owner password" -AsSecureString
  $env:M5_OWNER_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
  node supabase/tests/provision-local-owner.mjs
  Remove-Item Env:M5_OWNER_PASSWORD
  ```

  Bash equivalent: `read -rs M5_OWNER_PASSWORD && export M5_OWNER_PASSWORD`, run the script, then `unset M5_OWNER_PASSWORD`. Keep the password in a password manager if you need it again.
- *Run:* `node supabase/tests/provision-local-owner.mjs` (PowerShell or Bash, from the repo root). It creates the Auth user (email confirmed, display name "M5 Owner") if missing, then promotes exactly that profile from seller to owner. Re-running is safe: an existing account keeps its password and attributes, and an already-active owner is reported as unchanged. Any unexpected state (duplicate, inactive, odd role, missing profile) aborts without repairing anything.
- *Verify:* `select p.role, p.is_active from public.profiles p join auth.users u on u.id = p.id where u.email = 'm5-owner@example.com'` returns `owner`, `true`; the other profiles are unchanged; as that user `select public.is_owner()` is true (and false for a seller).
- *Remove (default):* `node supabase/tests/provision-local-owner.mjs --deactivate` sets `is_active = false` for that account only. Access stops at once because every policy checks `is_active` live.
- *Hard delete:* `--hard-delete` removes the account only if no row references it; it refuses otherwise. After the owner has saved a QR setting or touched any audited row, references exist (`settings.updated_by`, `created_by` / `updated_by`, orders, stock movements are `on delete restrict`), so deactivation is the only removal.
- After `supabase db reset` the account is gone (and so is its password): set a new `M5_OWNER_PASSWORD` and run the script again.

**M6C-3 test infrastructure (dev/test only, never Cloud).**

- *Concurrency scripts* (`checkout-race`, `catalog-race`, `store-race`, helpers in `supabase/tests/lib/db-fixture.mjs`) need migration 604, **an explicit `DB_URL`** (no default, so they can never fall back to the dev database) and a **disposable** database: the script reads `current_database()` from the server and refuses `postgres` or any name not matching `^m6[a-z0-9_]*$`, and refuses non-local hosts (error text never prints the URL). Each run creates its own Stores/members (never Comic Square) and deletes only those rows; re-running is safe. `store-race` covers: checkout in two Stores at once, one idempotency key in two Stores (second call `VALIDATION`), concurrent `adjust_stock` (same Store / across Stores incl. FORBIDDEN and NOT_FOUND), concurrent cancellation of one order (restored once) and of orders in different Stores, checkout vs cancellation, checkout vs stock adjustment; invariants: stock = initial + movements, no negative stock, no cross-Store rows, no idle-in-transaction sessions, no 40P01.
- *Retry policy (test scripts only; the app's retry logic is untouched):* only SQLSTATE `40001` / `40P01`, at most 5 attempts with exponential backoff and jitter, always with the same inputs and the **same idempotency key**; validation / authorization / NOT_FOUND / OUT_OF_STOCK are never retried. A lost connection during checkout is an uncertain outcome: the order is read back by its key first, and only if absent is the same key resent on a new connection. Exhausted retries fail with `operation` and SQLSTATE.
- *Empty-database build (how 01-12, `seed.sql` and the races were verified):* `create database m6c3_x` on the local container; restore the Supabase-managed schemas (`pg_dump -s -N public` of the local stack, restored as `supabase_admin`; about 7 harmless errors for objects that depend on `public`); recreate the `public` default ACLs (this stack grants EXECUTE/ALL to anon/authenticated/service_role on new objects per database); `create extension pgtap with schema extensions`; apply migrations 000-605 one by one in single transactions; run the 12 suites; run `seed.sql`. Suites are independent of existing rows (09 inserts its own category). `seed.sql` is for `db reset` and is not idempotent (a second run fails on duplicate keys).
- *Storage and provisioning scripts* (`storage/product-images.mjs`, `concurrency/image-race.mjs`, `provision-local-owner.mjs`) were updated for Store-prefixed paths and the membership model (the provisioner also needs `--store <uuid>`, defaulting to Comic Square, which must exist; it adds an owner membership idempotently and aborts on a conflicting one) but **were not run** after the update: the first two write to the local stack's Storage and database and cannot use a throwaway database. Run them only on a stack where 604 is applied and you accept the writes.
- *M6C-5 (migration 606, written and rehearsed on throwaway databases; NOT applied to the dev database).* (1) **Settings rows:** a new Store has no `settings` row. `public.init_store_settings(p_store_id)` creates it for a Store the caller OWNS (`is_store_owner`; Seller, non-member, unknown Store, NULL, inactive Owner: `FORBIDDEN`). It is `insert ... on conflict (store_id) do nothing`: repeating it or running it concurrently never creates a second row and never overwrites an existing one; it returns `{store_id, created}` and never writes a QR path. Authenticated-only (no anon / service_role). The QR save calls it before its compare-and-set update, so no manual step is needed for a new Store; Comic Square's row is untouched. Who modifies settings is unchanged: Owners of that Store only (RLS). (2) **Legacy QR:** `promptpay/test-qr.png` is Comic Square's. `store_assets_read` now lets a member read it only through Comic Square's own settings row; another Store pointing its row at the same path reads nothing (the settings CHECK still allows the value, which only breaks that Store's own preview). Store-prefixed paths, write and delete rules are unchanged; the object was not moved or deleted. A Store's own archive flag is still not checked (no archive feature). (3) **Store switching during a sale:** see "Store switching and revoked membership" below. Rollback: `supabase/rollback/20260101000606_store_settings_init_legacy_qr.down.sql` (drops the function, restores the 604 policy; created settings rows stay). Apply order: 604, 605, 606; the frontend that calls `init_store_settings` must be deployed before relying on it for a new Store, and the migration is harmless without it.
- *Store switching and revoked membership.* Manual switching is refused while a sale is submitting, unconfirmed (lost connection, same-key retry pending) or awaiting the customer's QR payment. If `my_stores()` stops listing the shown Store during such a sale (it refreshes on focus), the gate KEEPS that Store, shows a "your access was removed" banner with the sign-out button, and does not touch the Store's cart or saved attempt. Server-side, a revoked member's checkout / retry / replay / adjust_stock are all `FORBIDDEN` (membership is checked before the replay lookup), so an unconfirmed sale of a revoked member cannot be confirmed by them and stays saved on that device: there is deliberately no "abandon" (the owner can see whether the order exists, and re-adding the member lets the same key resolve it). Once the sale is resolved the Store re-resolves normally (another Store, the picker, or "No store access"). UI blocking is not authorization; the database is.
- *M6C-6 (migration 607, written and rehearsed on a throwaway Postgres container; NOT applied to the dev database).* **Archived Stores.** `stores.is_active = false` is the archive flag. Reads are unchanged: active members still read orders, sales history, products, stock history, settings and QR objects, and `dashboard_summary` still works; non-members and inactive members read nothing. Every INSERT/UPDATE on the seven Store tables of an archived Store fails with `STORE_ARCHIVED` (one BEFORE trigger, `require_store_active`, so RPCs and direct RLS writes are covered by the same rule): checkout, stock adjustment, product / variant / category writes, activation toggles, settings updates, `init_store_settings` and QR changes. **Cancelling an order (and restoring its stock) is blocked too**: unarchive first. Replaying an existing idempotency key on an archived Store still returns the stored order (it writes nothing). Because validation runs before the first write, a bad request may report its own error (e.g. `LAST_ACTIVE_VARIANT`) instead of `STORE_ARCHIVED`; the write is refused either way. The trigger takes FOR SHARE on the stores row, so an archive waits for writes in flight and no write can commit after it (store-race cases 10 and 11, separate connections). `set_store_active(p_store_id, p_active)`: active Owner of THAT Store only (Seller, non-member, inactive member, another Store's Owner: `FORBIDDEN`), idempotent, works on an archived Store (that is how it is unarchived). `my_stores()` now returns `is_active`; the app lists an archived Store read-only (banner, Owner gets "Unarchive", page body disabled). Archive button: Settings page, Owners. There is no member-management RPC, so "manage members" is not a feature yet. Rollback `supabase/rollback/20260101000607_store_archive_lifecycle.down.sql` REFUSES while any Store is archived. Apply order: 604, 605, 606, 607; the 607 frontend (reads `is_active`) must ship with it because `my_stores()` changes shape.
- *Pending-sale recovery.* Attempts live only on the seller's device; the server knows a sale only once `checkout` committed. States: (1) submitting / response lost (cash) and (4) seller confirmed PromptPay, response lost: outcome unknown, an order exists only if the call committed; (2) QR shown, not confirmed: nothing exists anywhere; (5) order exists, device stale: a same-key retry returns it (`replayed`), stock is not deducted twice; (6) known failure: cleared automatically (a retry refused AFTER the replay lookup, e.g. `OUT_OF_STOCK`, `STORE_ARCHIVED`, proves no order). Revoked member: every retry, replay, PromptPay confirmation and read-back is `FORBIDDEN`, so their outcome stays unknown; re-adding the member lets the original key resolve it. `find_order_by_request_key(p_store_id, p_key)` (read-only, works on archived Stores): a member sees whether THEIR OWN sale with that key exists, an Owner any sale of the Store, never another Store's. **M6C-9 (migration 609): register before checkout.** The app now calls `begin_checkout_attempt` (idempotent, same key) right before `checkout`, on every send and every retry. If that call cannot be read on the FIRST send, nothing was sent: the sale fails with "couldn't start the sale" and the cart is kept; on a RETRY the same failure proves nothing and the sale stays unconfirmed. Errors: `ATTEMPT_UNREGISTERED` (checkout of a key the server does not know, e.g. purged after 7 days: no order can exist), `ATTEMPT_LIMIT` (20 open registrations: finish or discard an unconfirmed sale), `ATTEMPT_BUSY` (retry shortly, same key), `ISOLATION_UNSUPPORTED` (a non READ COMMITTED session; nothing was written; the attempt is kept). Discard of a key nobody registered answers `ATTEMPT_UNREGISTERED` and creates nothing. If the owner or screen changed while a discard was in flight and the server answered `discarded`, the saved copy of that exact attempt is cleared and the screen is moved only if it still shows it. Archived Stores also refuse Storage uploads and deletes. Rolling back 608 or 609: run with `psql -1`; both refuse while their data exists. Limits to know: tombstones and finished registrations are permanent; the cap and the 7 days are literals in the function.

**Discard (M6C-7, migration 608; replaces the M6C-6 two-minute rule).** "Discard this sale…" (explicit confirmation) reads back by the original key ("exists" or "cannot tell" refuse), then calls `discard_checkout_attempt`, and only a server answer `discarded` clears the device attempt. Guarantee: once discarded, no request with that key can ever create an order (a late-committing lost request is refused with `ATTEMPT_DISCARDED`; a request still in flight makes the discard wait, then it reports `completed`). Answers: `completed` = the sale exists, use Check again to load it, nothing discarded; `ATTEMPT_BUSY` = the original request is still running, wait a few seconds and ask again with the same key; `FORBIDDEN`/offline = unknown, everything kept. Only the seller who made the attempt can discard it; an Owner cannot, and nothing is auto-marked paid. Discarded keys are permanent and are never reused; a retry of one says the sale was discarded and the seller starts a new sale (the cart is kept). Failed attempts (out of stock, validation, rollback) persist nothing, so the same key may be retried. Re-adding a revoked member: a completed key replays the same order, a discarded key stays discarded. Rolling 608 back is refused while any tombstone exists (they are permanent records). Lost connection: always read back by the ORIGINAL key before resending; never mint a new key. Limitations: a validation error (e.g. `OUT_OF_STOCK`) can be reported before `ATTEMPT_DISCARDED` (no order either way); tombstones are never purged; no Owner override, no audit of who discarded beyond the tombstone row (seller, Store, time), no Owner UI for key lookup (RPC only); advisory-lock hash collisions would only add waiting.
- *M6E (migration 610, database only; rehearsed on a throwaway Postgres container built as in M6C-3 (managed schemas copied schema-only; all 17 pgTAP files 910/910, the seven concurrency scripts incl. member-race 6/6, rollback then re-apply, rollback refusal with audit data); NOT applied to the dev database).* **Member management and the last-Owner guard.** `add_store_member`, `update_store_member` and `list_store_members` (active Owner of that Store only; archived Stores refuse writes with `STORE_ARCHIVED`); `store_members` still has no client grants. Trigger `keep_last_owner` refuses any change that would leave a Store without an ACTIVE Owner (`LAST_OWNER`, every writer incl. operator SQL), serialised per Store by a `FOR NO KEY UPDATE` lock on the stores row (READ COMMITTED only, else `ISOLATION_UNSUPPORTED`). `stores.archived_by/archived_at` are set when `set_store_active` archives an active Store. `adjust_stock` now rejects a NULL mode with `VALIDATION`. Tests: `17_member_management.test.sql` (66 assertions) and `concurrency/member-race.mjs` (RPC races, a direct-SQL race that only the trigger lock can pass, and REPEATABLE READ refusal; verified to FAIL when the lock or the guard is removed); the disposable-DB cleanups skip the guard for their membership deletes only. Rollback: `supabase/rollback/20260101000610_member_management.down.sql`. *Known limits:* the guard counts ACTIVE memberships only (a globally switched-off profile is not considered), TRUNCATE is not guarded, a concurrent double add shows the primary-key error, and there is no member-management UI or user lookup yet.
- *Two browser tabs:* the remembered Store is per user in localStorage; a Store picked in one tab is used by another tab on its next load or remount, but an already open tab keeps the Store it showed. Data access is unaffected (every RPC carries its Store and the database re-checks membership), so this is a display-consistency limitation only.

**Pre-flight before pushing `20260101000200` to a database that has data** (each must return no rows, otherwise the unique indexes fail):
```sql
select upper(btrim(sku)) from public.product_variants group by 1 having count(*) > 1;
select lower(btrim(name)) from public.categories group by 1 having count(*) > 1;
select id from public.products p where is_active and not exists (select 1 from public.product_variants v where v.product_id = p.id and v.is_active);
```

---

## 4. Product image orphans (M3b; manual, owner-run)

Unreferenced objects in the `product-images` bucket can appear after a failed step or a tab closed mid-upload. They are harmless and small. There is **no automatic cleanup job**. The report is read-only. Local note (2026-12-24): the headless-Chrome verification script resets `image_path` with plain SQL between scenarios, so it leaves unreferenced files behind; that is a property of the script, not of the app. The query below was executed against the local database on 2026-12-23 and lists unreferenced objects correctly (it was run without the 24-hour margin there to see test leftovers). It has not been run on Staging or Production.

```sql
-- Objects older than 24 hours that no product or variant references
select o.name, o.created_at, (o.metadata->>'size')::bigint as bytes
from storage.objects o
where o.bucket_id = 'product-images'
  and o.created_at < now() - interval '1 day'
  and not exists (select 1 from public.products p where p.image_path = o.name)
  and not exists (select 1 from public.product_variants v where v.image_path = o.name)
order by o.created_at;
```

Safe manual cleanup:
1. Run the report on local, then Staging, and only then Production, read-only each time. Save the output.
2. Keep the 24-hour margin so an upload in progress is never listed.
3. Review the list by eye. Every row must be an object you can explain as orphaned.
4. Delete **individual objects by exact path** through the Dashboard or the Storage API, not with SQL on `storage.objects` (that would leave the stored file behind). The database delete policy refuses any object that is still referenced, which is a second safety net.
5. Re-run the report right before deleting and after, and record both counts.
6. **Never empty the bucket and never delete by folder prefix** such as `products/<id>/`: the live image of that product is in the same folder as its orphans.
7. Take Production steps only with explicit approval; do not run any of this against Production as a test.


## 5. M6B-1 local membership mapping and rollback (dev/test only, never Cloud)

**Membership mapping.** The reviewed mapping file lives outside the repository (the script refuses a path inside it). Dry-run is the default and writes nothing:

```
node supabase/tests/comic-square-members.mjs --mapping <file>
node supabase/tests/comic-square-members.mjs --mapping <file> --apply   # only after explicit authorization
```

It refuses non-local targets, resolves accounts by exact email (missing or ambiguous aborts), never changes `profiles`, requires at least one active owner, and never accepts an active membership for `m3-inactive@example.com`. Re-running an applied mapping reports NOOP.

**Before any M6B-1 style change:** take a local `pg_dump -Fc` and a Storage object list into a folder outside the repository; run the read-only baseline probe before and after and diff them.

**Rollback of M6B-1.** `supabase/rollback/20260101000600_multi_store_expand.down.sql` removes the triggers, the `store_id` columns and the two new tables in one block. It is safe only while M6B-2 / M6C are not applied, only Comic Square exists, and `store_members` is empty (export memberships first). Orders and stock written after the migration are kept. After running it, mark the history with `npx supabase migration repair --status reverted 20260101000600`. Once a second store holds data, use a forward fix, not this script. Never use `supabase db reset` on a database that holds data you want to keep.


## 6. M6B-2 local environment guard and rollback (dev/test only, never Cloud)

**Environment files.** `.env` and `.env.local` must both hold the **local** stack (`VITE_SUPABASE_URL=http://127.0.0.1:54321`). Dev server, tests and local builds abort with a message (never the value) when `VITE_SUPABASE_URL` is anything else; only a Vercel build (`VERCEL` is set) may use a hosted project, and its values live in the Vercel dashboard, never in these files. The dev/test scripts under `supabase/tests/` additionally refuse any non-local host by parsed hostname. Do not use `--db-url`, `--linked`, `--remote` or `supabase link` for local work.

**Rollback of M6B-2.** `supabase/rollback/20260101000601_multi_store_constraints.down.sql` (not a migration; run by hand against the LOCAL database after a fresh backup) drops the composite keys and the per-store rules and restores the M6B-1 shape (global category-name and SKU uniqueness, the `settings` primary key on `id`). It changes no data and refuses unless only Comic Square exists, `settings` has exactly one row and names / SKUs are still globally unique. Afterwards run `npx supabase migration repair --status reverted 20260101000601`. If a second store holds data, use a forward fix instead. Revert the three hinted selects (`useStock.ts`, `useCatalog.ts`) only together with dropping the composite keys.

## 7. M6C-1 steps 602 / 603: apply order and rollback (dev/test only, never Cloud)

Apply 602, then 603, only after a fresh `pg_dump` outside Git. Neither changes who can do what, but both are blocked until separately approved for the dev database. Rehearse on a throwaway database first (`create database ...`, restore a fresh dump, verify `select current_database()` before every command); never against the dev database. Restore noise in `realtime`, `vault` and extension objects is expected (see ARCHITECTURE.md section 15).

**Rollbacks** (`supabase/rollback/`, not migrations; local only, one DO block each): `20260101000603_store_helpers.down.sql` first (refuses while a policy or function still calls the helpers: roll back 604 first, never CASCADE), then `20260101000602_store_id_not_null.down.sql` (restores `UNIQUE (store_id) NULLS NOT DISTINCT` and drops NOT NULL; refuses once `settings.id` is gone, i.e. after 605). They modify no data. After NOT NULL is removed a NULL `store_id` is possible again, and the composite foreign keys skip it (MATCH SIMPLE); only `legacy_fill_store` fills it on insert. Afterwards: `npx supabase migration repair --status reverted <version>`.

## 8. M6C-1 steps 604 / 605: apply order and rollback (dev/test only, never Cloud)

Do not apply 604 before the frontend that passes `p_store_id` is ready to deploy with it (old RPC signatures are dropped). Order: fresh `pg_dump` outside Git; throwaway rehearsal (`create database`, restore, check `select current_database()` before every command); 604 with the frontend; verify; later 605, only after the frontend passes `store_id` on every insert and filters settings by it. Never run `supabase test db` against the dev database after applying (it advances `orders_order_no_seq`); use a throwaway clone. `supabase migration up` applies every pending migration, so to apply 604 alone keep 605 out of the migrations folder (temporary `--workdir` as used for 602) until it is time.

**Rollbacks:** `supabase/rollback/20260101000605_drop_legacy_store_fill.down.sql` first (recreates `legacy_fill_store`, its triggers and `settings.id`; column order of `settings` differs from the original), then `20260101000604_store_authorization.down.sql` (refuses with more than one Store, if 605 is still applied, or if a row already uses a Store-prefixed image/QR path: those objects have to be moved by an operator first).

**Uncovered:** the concurrency scripts under `supabase/tests/concurrency/`, `supabase/tests/storage/product-images.mjs`, `provision-local-owner.mjs` and `seed.sql` are not updated for the Store model.
