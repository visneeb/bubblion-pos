# Supabase Cloud Staging Deployment Checklist

Status: **prepared, NOT executed.** Every box below is unchecked on purpose. A box may be ticked only with evidence (command output, screenshot, or SQL result) pasted into the "Evidence log" at the end. Nothing here touches Production.

Source: `docs/SECURITY-REVIEW.md` (risks R1, R2, R4, R8, R11 drive most of this). Production steps stay in `docs/OPERATIONS.md`; Staging is the rehearsal for them.

Ground rules
- Staging is a **separate Cloud project** with its own URL, keys, DB password and Vercel env scope. Never link the CLI to Production while doing this.
- Never paste the service-role key, DB password or JWT secret into the repo, docs, chat, or the frontend. Keep them in a password manager. Only the **anon** key and URL are ever used by the app.
- No destructive SQL (`drop`, `truncate`, unscoped `delete`, `db reset --linked`) is part of this plan. Cleanup is by dropping the whole Staging project, or by scoped statements on rows tagged as test data (§6).
- `seed.sql` is never run on Cloud.

---

## A. MANDATORY before first Staging push

### A1. Create and isolate the project
- [ ] New project named `comic-square-pos-staging`, same region as the planned Production region.
- [ ] Record project ref in the evidence log (the ref is not secret; keys are).
- [ ] DB password stored in a password manager only.
- [ ] Confirm in `supabase/.temp/project-ref` (after link) that the ref is the **Staging** one before every CLI command that writes. Run `npx supabase projects list` and look for the link marker.

### A2. Auth configuration (Dashboard; `db push` does NOT apply `config.jsonc`)
- [ ] Authentication → Sign In / Providers: **Allow new users to sign up = OFF**.
- [ ] **Allow anonymous sign-ins = OFF**.
- [ ] Phone, OAuth and other providers OFF; Email ON.
- [ ] Site URL and redirect allow-list = Staging frontend URL only (no wildcards, no Production URL).
- [ ] Email confirmations: decide and record (invited users are created with Auto Confirm).

### A3. Signup probe, BEFORE any user exists (R1)
Send with the Staging **anon** key (read it from the Dashboard into a shell variable; do not save it to a file):
```bash
curl -s -w "\nHTTP %{http_code}\n" -X POST "https://<staging-ref>.supabase.co/auth/v1/signup" \
  -H "apikey: $STAGING_ANON_KEY" -H "Content-Type: application/json" \
  -d '{"email":"probe@example.test","password":"Probe-pass-123"}'
```
- [ ] Result is HTTP 422 `signup_disabled` (local stack returned exactly this after restart; Cloud result is **not yet known**).
- [ ] Anonymous probe: `POST /auth/v1/signup` with body `{}` is also rejected.
- [ ] `POST /auth/v1/token?grant_type=password` with a non-existent user returns 400 (not 5xx).
- [ ] Dashboard → Users list is still **empty** afterwards. If the probe created a user: stop, fix A2, delete that user (Dashboard UI, single user), re-probe.

### A4. Migration deployment
- [ ] `npx supabase link --project-ref <staging-ref>`
- [ ] `npx supabase db push --dry-run`: output lists exactly `20260101000000_schema_rls.sql`, `20260101000100_rpcs.sql`, `20260101000200_catalog_integrity.sql` and `20260101000300_product_images.sql`, nothing else.
- [ ] `npx supabase db push`
- [ ] `npx supabase migration list` shows all four applied, local = remote.
- [ ] Confirm `seed.sql` was not applied: `select count(*) from public.products;` = 0 (read-only SQL Editor query).
- [ ] Types: `npx supabase gen types typescript --linked` has no diff against the committed types file (once the file exists).

### A5. Storage configuration
- [ ] Bucket `store-assets` exists, **public = false**, limit 2 MiB, MIME png/jpeg/webp (migration created it; verify in Dashboard, R4).
- [ ] Storage → Policies show: read for active sellers; insert/update/delete for owner only.
- [ ] Upload a 3 MiB file and a `.gif` as owner via the Storage API/Dashboard: both rejected (R4: limits are enforced by the Storage API, so test through it, not SQL).
- [ ] Anon request to `/storage/v1/object/public/store-assets/<any>` returns 400/404, not a file.

### A5b. Storage: `product-images` bucket (M3b migration exists locally; nothing below has been run on Cloud)
Separate from A5. Do **not** change the A5 checks: `store-assets` stays private and anonymous access to it must keep returning 400/404.
- [ ] Bucket `product-images` exists, **public = true**, limit 1 MiB, MIME `image/webp` and `image/jpeg` (verify in Dashboard; limits are enforced by the Storage API, test through it).
- [ ] Storage → Policies for `product-images`: INSERT and DELETE for active sellers with path rules; SELECT for active sellers; **no UPDATE policy**.
- [ ] Seller uploads a valid image to `products/<existing product id>/<uuid>.webp`: succeeds.
- [ ] Seller upload to a wrong folder, an unknown product id, a wrong extension, or another bucket: rejected.
- [ ] Seller uploads a 2 MiB file and an `image/gif`: both rejected. Seller overwrite of an existing object: rejected.
- [ ] **Public read vs listing:** anonymous `GET /storage/v1/object/public/product-images/<known path>` returns the file (200); anonymous list (`POST /storage/v1/object/list/product-images`) returns nothing or is rejected.
- [ ] Anonymous upload and anonymous delete: rejected.
- [ ] Seller delete of an object referenced by a product or variant: rejected; delete of an unreferenced object: allowed.
- [ ] Inactive seller upload and delete (delete an **unreferenced** object, otherwise the reference rule hides a broken role check): rejected.
- [ ] Seller move (rename) of a referenced and of an unreferenced object: rejected; copy to another bucket or an invalid path: rejected.
- [ ] `store-assets` re-check after the M3b migration: anonymous list, public route and `/object/authenticated/` route all return nothing or 400/404.
- [ ] Note: for this public bucket `/object/authenticated/product-images/<known path>` also serves a known name to anonymous callers (same as the public route). That is expected, not a failure.
- [ ] Test objects created here are deleted afterwards through the Storage API (unreferenced ones only).
- [ ] A4 expects four migrations (`20260101000300_product_images.sql` is the fourth). The same checks pass locally (41 Storage API tests, pgTAP 04: 60 assertions, closeout 2026-12-24); **none of this has been run on Staging or Production** (M3b is Completed — Locally Verified only).

### A6. RLS, grants and function permissions (read-only SQL in SQL Editor)
Run the same assertions as the local pgTAP structural checks. Paste the results in the log.
- [ ] RLS on for every public table:
  `select relname, relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and relkind='r';` → all `true`.
- [ ] Policy count equals local (21 at last local check): `select count(*) from pg_policies where schemaname='public';`
- [ ] No anon table privileges: `select * from information_schema.role_table_grants where grantee='anon' and table_schema='public';` → 0 rows.
- [ ] `authenticated` has no INSERT/DELETE on `profiles`, no write on `orders`, `order_items`, `stock_movements`; no UPDATE on `stock`, `role`, `is_active` (`information_schema.column_privileges`).
- [ ] Function EXECUTE matrix: only the 8 intended client RPCs (not the internal `price_cart`) executable by `authenticated`; none by `anon`/`public`; trigger functions (`handle_new_user`, `set_audit`, `touch_settings`) not executable by `authenticated`:
  `select p.proname, has_function_privilege('authenticated', p.oid,'execute') a, has_function_privilege('anon', p.oid,'execute') n from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public';`
- [ ] Every SECURITY DEFINER function has `search_path=""`: `select proname, proconfig from pg_proc where prosecdef and pronamespace='public'::regnamespace;`
- [ ] Supabase **Security Advisor** (Dashboard → Advisors) run; any warning is recorded and either fixed or justified.

### A7. Realtime
- [ ] `select tablename from pg_publication_tables where pubname='supabase_realtime' and schemaname='public';` → exactly `categories`, `products`, `product_variants`.
- [ ] Realtime settings: "Allow public access" / anonymous channels off (Dashboard → Realtime settings). An unauthenticated client subscribing to `products` receives nothing.
- [ ] Two signed-in sessions: stock change in one appears in the other (also covered by smoke test S7).

### A8. Owner bootstrap (correct order matters)
1. A3 passed (signup closed), A4 applied.
2. Dashboard → Authentication → Users → **Add user → Create new user**: owner email, strong password, **Auto Confirm**. Metadata optional `{"display_name":"Owner"}`.
3. The `on_auth_user_created` trigger creates an active `seller` profile. Verify: `select id, role, is_active from public.profiles;` → one row, `seller`.
4. SQL Editor, single guarded statement:
   ```sql
   update public.profiles set role = 'owner'
    where id = (select id from auth.users where email = '<staging owner email>');
   ```
   Expect `UPDATE 1`. On `UPDATE 0` stop and check the email; do not loosen the `where`.
5. [ ] Verify exactly one owner: `select count(*) from public.profiles where role='owner';` = 1.
6. [ ] Negative check as that user once signed in (smoke test S3): the PostgREST request `PATCH /rest/v1/profiles?id=eq.<own id>` with `{"role":"owner"}` for a *seller* is rejected.
7. Create one test seller the same way (no promotion).

### A9. Staging env wiring
- [ ] Vercel **Preview** scope (or a dedicated Staging environment) holds `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` of **Staging**. Production scope is untouched.
- [ ] No service-role key, DB password or connection string in any Vercel variable or `.env*` committed file (`git`/file search for `service_role` and `postgres://` finds nothing in tracked files).

---

## B. Cloud smoke tests (all MANDATORY unless marked optional)

Run as the Staging owner and Staging test seller. **Persistence column** says what each test leaves behind. All data created by tests must carry the tag in §6.

| # | Test | Steps | Pass criteria | Persists |
|---|---|---|---|---|
| S1 | Anon is blind | Anon key, no session: `GET /rest/v1/products`, `/orders`, `/profiles`; `POST /rest/v1/rpc/checkout` | Empty/401/403 everywhere; RPC refused | Nothing |
| S2 | Inactive access | Deactivate test seller (`update public.profiles set is_active=false where id='<seller>'`), call each RPC and read products | `FORBIDDEN` / no rows; reactivate afterwards | Profile flag only (restored) |
| S3 | Seller cannot escalate | As seller: `PATCH product_variants {stock}`, `PATCH settings`, `PATCH profiles {role}`, direct `POST orders` | All rejected | Nothing |
| S4 | create_product + adjust_stock | Owner/seller: `create_product` with 2 variants, tag in name; duplicate SKU → `DUPLICATE_SKU`; `adjust_stock` add, set, remove with reason; no reason → `REASON_REQUIRED` | Stock and movement rows match (before/after); negative result blocked | Product, variants, movements (tagged) |
| S5 | QR payment | Owner uploads QR (seller upload rejected); `preview_checkout` creates no order (count before/after); `checkout` with `promptpay_qr` | One order, items with snapshots, one sale movement per line, stock decreased; replay of same `client_request_id` → `replayed=true`, no second deduction | Order(s) (cannot be deleted) |
| S6 | Cancellation | `cancel_order` with reason; cancel again | Stock restored exactly once; second call rejected | Cancelled order |
| S7 | Realtime | Two sessions; change stock via `adjust_stock` | Other session sees the update; orders do NOT broadcast (R5) | Movement |
| S8 | Concurrent checkout (§7) | Stock 1, two sellers fire simultaneously, repeated | Exactly one success, one `OUT_OF_STOCK`, one order, stock 0, no duplicate movements | Orders (tagged) |
| S9 | Dashboard timezone (optional) | Create an order near 00:00 Bangkok only if convenient; otherwise rely on the local pgTAP evidence | `dashboard_summary` day boundaries use Asia/Bangkok | Order |

Rule: if any S-test fails, stop, do not proceed to Production, record the output, fix via a **new** migration (never edit an applied one).

---

## 6. Persistent test data: what it is, how to isolate and clean it

Tests that create persistent rows: S4, S5, S6, S7, S8 (and S9). `orders`, `order_items`, `stock_movements` have **no DELETE grant** for clients by design, and cancelled orders stay as rows.

Isolation rules:
1. **Staging only.** These tests are never run on Production (an order there is real accounting data). Production gets only the read-only/permission checks (S1, S3 and structural SQL in A6) plus a single, owner-approved, tagged order if a real go-live check is wanted (document that order id).
2. **Tag everything.** Test products/variants: name prefix `ZZ-TEST-`, SKU prefix `ZZT-`. Test orders contain only those variants, so they are identifiable through `order_items.sku like 'ZZT-%'`.
3. **Disposable users.** Use a dedicated test seller (`staging-test@…`), never the owner, as the order seller.
4. **Cleanup options, safest first**
   - a. **Drop and recreate the Staging project** (cleanest; do it when the run is finished, or before each rehearsal of the full checklist). No SQL deletes needed, no Production impact since it is a different project.
   - b. **Leave the rows** and filter them out (they are tagged). Acceptable on Staging; reports will include them.
   - c. **Scoped delete as `postgres` on Staging only**, never on a project whose ref you have not re-verified: first run the equivalent `select` and review the row count, then delete in FK order (`stock_movements` → `order_items` → `orders` → `product_variants` → `products`) with `where sku like 'ZZT-%'`-derived ids. This is the only destructive SQL in this document, it is optional, and it must not be run unless the project ref has been checked twice.
5. **Never** use `truncate`, unscoped `delete`, or `db reset --linked` on any Cloud project.

---

## 7. Pooler and concurrency strategy (check #7)

Facts (Supabase documentation as I know it; **verify in the Dashboard → Connect for the Staging project before relying on them**):
- Direct connection `db.<ref>.supabase.co:5432` (IPv6 unless the IPv4 add-on is enabled).
- Supavisor **session mode** (port 5432 on the pooler host): one backend per client session, behaves like direct.
- Supavisor **transaction mode** (port 6543): a backend is assigned only for the duration of a transaction; prepared statements and session state (`set`, advisory session locks) are not safe across statements.
- Supabase clients (supabase-js, PostgREST) do not use these connection strings. Each RPC call is a PostgREST request that runs as **one transaction** inside PostgREST's own pool.

Impact on our tests:
1. **Correctness of `checkout` is unaffected by any pooler.** The lock (`FOR UPDATE`) is transaction-scoped and the RPC is one transaction.
2. **`checkout-race.mjs` as written is not valid against Cloud:** it refuses non-local URLs (intentional guard, keep it), it uses `set local role` / JWT claim simulation that a real session does not need, and test 2 (hold an uncommitted transaction open and watch `pg_stat_activity`) needs a *session-stable* connection. It must not be pointed at the transaction pooler (port 6543): the "A holds, B waits" proof and the idle-in-transaction invariant would be misleading.
3. **Recommended Cloud concurrency test (S8):** a separate small script that signs in two real users (anon key + password, no service key) and fires two `POST /rest/v1/rpc/checkout` requests with `Promise.all`, repeated N rounds on freshly created stock-1 variants. This exercises the true production path (PostgREST → RPC → locks), needs no DB password, and is pooler-independent. Pass criteria as in S8. It does not give the lock-wait proof; that proof stays a local/direct-connection test.
4. If a direct-connection version is wanted on Staging: use the **direct** or **session-mode** string, add an explicit allow-list for the Staging host in the script guard (never a generic "not local" bypass), and keep the password in an env variable that is not committed.
5. Connection limits: Free/small tiers have a small pool; keep rounds modest (the local 10-seller test is not needed on Cloud) to avoid false failures from pool exhaustion.

Status: none of this has been executed. The S8 script **does not exist yet**.

---

## 8. CI strategy for future migrations (proposal; nothing implemented)

Order of jobs on every PR that touches `supabase/**` or `src/**`:
1. `npm run check` (lint, typecheck, vitest, build).
2. **Local stack job:** `supabase start` → `supabase db reset` (applies all migrations + seed from scratch, proves a clean build) → `supabase test db` (pgTAP) → `npm run db:test:concurrency`. This is the existing evidence set and runs in Docker on the CI runner.
3. **Migration lint:** `supabase db lint` (plpgsql_check/security hints) and a check that `supabase gen types` output equals the committed types (fails on drift).
4. **Immutability check:** fail the PR if a migration file that already exists on `main` is modified (only new files allowed after the first Cloud push). Today migrations are still editable because nothing is deployed; this rule starts at the first push.
5. **Upgrade-path test (after the first Cloud push):** restore/apply the previous release's migrations, then apply the new ones, then run pgTAP. Catches migrations that work from empty but fail on existing data.
6. **Secret scan** (e.g. gitleaks) and a grep gate for `service_role` in `src/`.
7. **CD, manual:** `db push` to Staging runs only on merge to `main` with a protected, manually approved environment; Production push is a separate manually approved job after Staging smoke tests are recorded. CI holds the Staging DB password/access token as encrypted secrets; Production secrets are not available to PR jobs.
8. Post-deploy smoke script against Staging (S1, S3, S8 above, using anon key + test users).

---

## 9. Mandatory vs optional

**MANDATORY before pushing anything to Staging:** A1, A2, A3.
**MANDATORY before calling Staging "verified" (gate to Production):** A4–A9, S1–S8, evidence log filled, SECURITY-REVIEW risks R1, R2, R4 re-assessed with real Cloud results.
**MANDATORY before any Production push:** all of the above plus `docs/OPERATIONS.md §2` and a decision on R8 (no persistent test orders on Production).

**OPTIONAL improvements (do not block):**
- CI pipeline in §8 (steps 2–6 are cheap and recommended before M3; 5, 7, 8 can wait for the first real migration after go-live).
- S9 timezone smoke test on Cloud (already covered by pgTAP locally).
- Case-insensitive SKU uniqueness (R3), realtime for orders (R5), UI for deactivation (R7).
- A Cloud S8 variant over a direct connection (§7.4).
- Scripted version of A3/A6/S1/S3 so they run on every deploy.
- Branching/preview databases (Supabase Branching) instead of a long-lived Staging project.

---

## Evidence log (fill during execution; empty = not executed)

| Check | Date | Who | Evidence (command output / link) | Result |
|---|---|---|---|---|
| A1 | | | | not executed |
| A2 | | | | not executed |
| A3 | | | | not executed |
| A4 | | | | not executed |
| A5 | | | | not executed |
| A6 | | | | not executed |
| A7 | | | | not executed |
| A8 | | | | not executed |
| A9 | | | | not executed |
| S1–S8 | | | | not executed |
