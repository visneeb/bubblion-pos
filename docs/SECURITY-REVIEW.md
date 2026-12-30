# Database and security review (pre-Cloud)

Scope: the two migrations, `seed.sql`, storage and realtime config. Everything below marked **verified** was executed against the local stack (Supabase CLI, Postgres, server TZ = UTC). Nothing was run against Cloud.

## 1. What was executed

| Check | Command | Result |
|---|---|---|
| pgTAP `01_pos` + `02_rpcs_security` | `npx supabase test db` | 124 assertions, PASS (re-run after a stack restart) |
| Concurrency, real separate connections | `npm run db:test:concurrency` | 6/6 pass (also after restart) |
| Negative control: `checkout` without `FOR UPDATE` | temporary function swap, then `db reset` | 3/6 failed as expected, so the tests detect a missing lock |
| Local sign-up probe | `POST /auth/v1/signup` with anon key | before restart **200 (user created)**; after restart **422 `signup_disabled`** |
| App checks | `npm run check` | lint, typecheck, vitest (5), build pass |

## 2. Locking strategy (`checkout`)

1. Cart lines are deduplicated; `SELECT … FROM product_variants WHERE id IN (…) ORDER BY id FOR UPDATE` locks every involved variant **in sorted id order**. Same order for every transaction means no deadlock cycles (tested: opposite line order, 20 rounds).
2. The second buyer blocks on that lock. When the first commits (READ COMMITTED), the waiter re-reads the committed row, `price_cart` is evaluated after the lock, sees stock 0 and raises `OUT_OF_STOCK`. The whole transaction rolls back: no order, items or movements.
3. Idempotency: unique `orders.client_request_id`, **re-checked after the locks**, so two simultaneous identical requests give one order and one `replayed = true`.
4. Backstop: `CHECK (stock >= 0)`. Without the lock the loser fails with `product_variants_stock_check` instead of `OUT_OF_STOCK`: data stays intact but the error contract breaks (this is the negative control).
5. `cancel_order` locks the order row first, then variants, and a partial unique index `stock_movements_restore_once` makes stock restoration happen once even if the code path were wrong.

Proven by the concurrency suite: stock 1 / two sellers → exactly one success, one `OUT_OF_STOCK`, one order, stock 0, no duplicate movements (50 rounds); a lock-wait is observed in `pg_stat_activity` (`wait_event_type = 'Lock'`) rather than assumed; 10 sellers / stock 3 → exactly 3 succeed; final invariants (no orders without items, no items without sale movements, no idle-in-transaction sessions, no negative stock).

## 3. Review findings

| Area | Result | Evidence |
|---|---|---|
| RLS | Enabled on every public table. Policies check `is_active_seller()` / `is_owner()` live. | pgTAP |
| Column grants | `authenticated` cannot write `stock`, `role`, `is_active`; no INSERT on `profiles`; no DELETE anywhere; no direct writes to orders, items, movements. `anon` has no table privileges. | pgTAP |
| Function EXECUTE | Only 8 intended functions are executable by `authenticated`; none by `anon`/`public`. | pgTAP + live catalog |
| SECURITY DEFINER | Every one has `search_path = ''` and schema-qualified references. | pgTAP |
| **Fixed in review** | `handle_new_user`, `set_audit`, `touch_settings` were executable by `authenticated`; EXECUTE revoked (they are trigger functions, never client-callable). | migration `…0100_rpcs.sql` |
| **Fixed in review** | Duplicate SKU surfaced as a raw unique-violation; `create_product` now raises `DUPLICATE_SKU` (and `VALIDATION` for bad input). | pgTAP |
| **Fixed in review** | Storage bucket had no limits; now private, 2 MiB, png/jpeg/webp. | pgTAP |
| Audit spoofing | `created_by` / `updated_by` / `performed_by` / `seller_id` come from `auth.uid()` via triggers or RPCs; client-sent values are overwritten or rejected. | pgTAP |
| Stock constraints | `CHECK (stock >= 0)`; adjustments require a reason; every change writes a movement with before/after. | pgTAP + concurrency |
| Transaction boundaries | Each RPC is one transaction; failure paths leave no partial rows (counted before/after). | pgTAP |
| QR checkout | Preview writes nothing; confirm creates order + items + payment fields + movements atomically; replay is a no-op. | pgTAP |
| Timezone | `dashboard_summary` converts bounds with `at time zone 'Asia/Bangkok'`; tested at 23:59/00:00 Bangkok under session TZ Pacific/Auckland and America/Los_Angeles. | pgTAP |
| Inactive seller | Every RPC `FORBIDDEN`; reads return nothing; cannot reactivate self. | pgTAP |
| Owner-only settings | Seller INSERT/UPDATE/DELETE on settings blocked; seller cannot upload to the bucket; owner can. | pgTAP |
| Realtime | Publication contains only `categories`, `products`, `product_variants`. Orders and stock movements are not broadcast. | live query + pgTAP |

## 4. Unresolved risks (honest list)

- **R1 Cloud sign-up gate is unverified.** Local sign-up was actually **open** until the stack was restarted after editing `config.jsonc`. On Cloud the config file is not applied by `db push`; the toggles must be set in the Dashboard and probed (OPERATIONS §2C–D) before creating any user.
- **R2 Concurrency/security tests ran only locally.** Cloud (pooler, different Postgres minor, Auth settings) is untested until the post-deploy smoke tests are run.
- **R3 SKU uniqueness is case-sensitive: RESOLVED locally in M3** (`upper(btrim(sku))` and `lower(btrim(name))` unique indexes, pgTAP and concurrency tested). Not yet on Cloud.
- **R4 Bucket limits (size, MIME) are enforced by the Storage API**, not by the database; SQL-level inserts into `storage.objects` by the owner are not size-checked.
- **R5 Orders/movements are not realtime.** Sellers see other sellers' sales on next fetch, not live. Decision for M7.
- **R6 Payment is columns on `orders`, not a separate table.** Intentional (YAGNI, constrained per method); revisit if multiple payments per order or refunds-to-method arrive.
- **R7 Deactivation is SQL-only**; no UI. The owner can deactivate themselves by SQL and lock out the project; keep the Dashboard access.
- **R8 Production smoke tests create real orders.** There is no DELETE; test orders can only be cancelled (stock restores, rows remain and show in history). A throwaway staging project avoids this.
- **R9 Deactivated users' JWTs stay valid until expiry.** No data access results because every policy and RPC checks `is_active` live, but the session itself is not revoked.
- **R10 Documentation drift:** `docs/components/sticker-sheet.html` (latest approved sheet, copied unmodified 2026-12-23) shows the ฿ symbol; the app uses the `THB` prefix per `DESIGN.md`. The sheet is a reference only, not code.
- **R11 `supabase/seed.sql` is dev-only.** It must never be run on Cloud; nothing in the pipeline prevents that except discipline.

## M2 final review (2026-12-23)

**Cloud incident (disclosed).** An early run of `npm run verify:signup` read `.env`, which points at the Cloud project. Two requests were sent: signup returned HTTP 400 `email_address_invalid` and anonymous sign-in returned HTTP 422 `anonymous_provider_disabled`. No user was created as far as the responses show, but nothing was checked in the Cloud logs.
- **Cloud signup is NOT verified as disabled.** The 400 came from email validation, before the signup gate was evaluated, so it says nothing about the setting. Verify through Dashboard → Authentication → Sign In / Providers (evidence: screenshot or exported setting) and a probe with a valid-format address against **Staging**, per `STAGING-DEPLOYMENT.md`. Do not probe Production.
- `verify:signup` now reads `.env.local` only (local stack). The anonymous probe result (422) is the only Cloud-side fact established, and only for the anonymous provider.
- Owner to-do: look at Dashboard → Authentication → Users and Logs for any user or request from the probe time.

**Reviewed, no change needed:** no service-role key anywhere in `src/`, `index.html`, `scripts/`, `vite.config.ts` or the built bundle (the only `sb_secret_` match in `dist` is supabase-js's own key-prefix check). Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` are read by the frontend. `.env` and `.env.local` are git-ignored; only `.env.example` is tracked. The local bootstrap used the local service key through the local admin API from the shell only (never in frontend code).

**R12 `dist/` built locally embeds whatever `.env.local` holds** (the local URL and key). Vercel builds have no `.env*` files, so production is unaffected, but never deploy a locally built `dist/`.

## M3 review (2026-12-23, local only)

- **Found by the existing structural test:** the two new RPCs were executable by `anon` through PUBLIC (default privileges do not cover them). Fixed with an explicit `revoke ... from public, anon` before the grant; the test now passes. Lesson: every new function needs that revoke.
- **Closed bypasses:** direct `is_active` writes and direct `products` INSERT were possible through PostgREST and would have broken the variant invariants. Both privilege paths (table and column) are revoked and asserted. On this Postgres a table-level REVOKE also clears column grants; the explicit column revokes are defence in depth.
- **Concurrency:** product-row lock serialises variant/product activation. Negative control run (lock removed): both sessions succeeded and the race test failed.
- **R13 invariant scope.** "An active product has an active variant" holds for every path through the API. It does not stop the `postgres` role / SQL editor, which bypasses grants (same as every rule here).
- **R14 Partial add-variant.** Adding a variant with starting stock is two calls (insert, then `adjust_stock`). If the second fails the variant exists at stock 0; the UI says so and the seller uses Adjust.
- **R15 Last-write-wins** on product/variant edits (no optimistic lock), as already documented in ARCHITECTURE section 10.
- **Low-stock threshold:** the app uses 3. `dashboard_summary.low_stock` still uses 5. Must be changed to 3 before M7 (tracked in the M7 roadmap row).

## M3b review (2026-12-23, local only)

**Completed — Locally Verified** (2026-12-24, local only) (closeout below). First run 2026-12-23: pgTAP 246, Storage API 18/18, image race 8/8, browser 36/36; all reproduced or exceeded on 2026-12-24. Not on Cloud. Existing decisions above stay in force; `store-assets` is unchanged.

- **New bucket `product-images`:** public read, writes by active sellers only, 1 MiB, webp/jpeg. Insert and delete are restricted to `products/<existing id>/` and `variants/<existing id>/` paths. **No UPDATE policy**, objects are immutable (new UUID per upload). Delete is refused by policy while a product or variant row references the path. Anonymous users can read a known URL but cannot list, upload or delete.
- **R16 Public product photos.** Anyone with an exact URL can view a photo. Names are random UUIDs and listing is blocked. Accepted because photos are merchandise images; nothing sensitive may be stored in this bucket. Reversible to a private bucket with signed URLs.
- **R17 Image dimensions are validated only in the browser.** A signed-in seller using the Storage API directly can store a 1 MiB image of any dimensions (the size and MIME limits still apply, and they are enforced by the Storage API, as in R4). Server-side dimension validation (Edge Function) is deferred. Accepted for the MVP.
- **R18 Orphaned objects.** Failed steps, a failed old-file delete, or a tab closed mid-upload can leave unreferenced objects. They never break references (the row is changed first). There is no automatic cleanup job; a manual report and cleanup procedure is in `OPERATIONS.md`.
- **R19 Upload cancellation race.** A late upload response must not attach an image after the user cancelled. Mitigation by design: cancellation token, commit point at "Saving", delete-on-late-completion. Covered by unit tests, a held-upload headless-Chrome run (2026-12-23, reproduced 2026-12-24) and the 8-round replacement race (re-run 2026-12-24: 8/8).
- **Least privilege:** UPDATE on one new column per table, INSERT/DELETE on one bucket under path rules. No service-role key, no client-submitted actor. Concurrent replacement uses compare-and-set on `image_path`.
- **Found by the new pgTAP tests:** inside the storage policies, a bare `name` resolved to `products.name` / `product_variants.name` (the table in the subquery), so the insert policy raised a uuid cast error and the delete policy compared the wrong column and would never have matched. Fixed by writing `objects.name` everywhere in the subqueries; the delete-protection tests now prove referenced files are kept.
- **Note:** plain SQL deletes on `storage.objects` are blocked by `storage.protect_delete`; only the Storage API deletes. pgTAP sets the API's own session flag for its delete cases; the Storage API script tests the real path.
- **R19 status:** the cancel-before-save and late-upload cases are covered by unit tests and by a headless-Chrome run that holds the upload request, cancels, releases it, and confirms no `image_path` change and the object was deleted. Concurrent replacement: 8/8 rounds, one winner each.
- **Not tested:** Cloud (Staging checklist A5b not run), real phones, a tab closed mid-upload (orphan is possible, see the report in `OPERATIONS.md`).

### M3b closeout (2026-12-24, local only)

Full detail and the mutation table: `PRODUCT-IMAGES-PLAN.md` section 17. Nothing was run on Cloud, Staging or Production.

- **Storage negative controls: passed.** pgTAP 04 is 60/60; the Storage API script is 41/41 with real JWTs (active seller, inactive seller with a still-valid token, anonymous, owner). Covered: insert to existing product and variant paths; rejected for inactive seller, anonymous, nonexistent product or variant, wrong folder, bad extension, other or missing bucket, `..`, upper-case id, trailing newline; no overwrite by anyone; **move** and **copy** to invalid destinations rejected; delete refused for referenced (product and variant), invalid-path, other-bucket objects and for inactive and anonymous callers **on unreferenced objects**; anonymous listing empty on every prefix.
- **Review finding (test weakness, fixed):** the earlier anon and inactive-seller delete checks targeted objects that were also referenced, so they proved only the reference rule. The new checks use unreferenced targets plus a positive control.
- **Mutation testing of the policies:** 13 mutations, 11 detected. Removing `is_active_seller()` from the delete policy, or from the insert policy, is not detected **on its own** because the SELECT policy and RLS on `products`/`product_variants` also exclude inactive sellers (defence in depth); removing both layers is detected. Do not remove these checks as redundant.
- **Referenced-object protection verified for both** `products.image_path` and `product_variants.image_path` through pgTAP, the Storage API, a mixed batch delete and mutation tests. The `objects.name` fix is present in the live policy SQL.
- **store-assets regression: passed.** Still private on the public and authenticated routes, four policies unchanged, owner-only writes, no new reach.
- **R20 Public bucket serves what was uploaded.** Any bytes up to 1 MiB declared as `image/webp` or `image/jpeg` are accepted (same cause as R17) and are served with that content type. `x-content-type-options` was not observed on the local stack. A browser will not run such a file as a page because of the declared image type; accepted for the MVP, reassess if the bucket ever holds anything else. A public bucket also serves a known name through `/object/authenticated/`; that is the same data as the public route.
- **Observed behaviour, not a defect:** the Storage API collapses `//` to `/` before policy evaluation; the stored name is the valid one.
- **Types:** `database.types.ts` is identical to generator output apart from formatting; six lines differ from HEAD, all `image_path`.
- **Final run after the approved `db reset`:** pgTAP 256/256, Storage API 41/41, race 8/8, concurrency 13/13, Vitest 132, browser 36/36. The earlier one-assertion failure in 01 was local data (it needs a database with no seeded users). Reproduced in order on a second clean reset the same day. Residual risks listed in `PRODUCT-IMAGES-PLAN.md` 17.8 stay open.

## M4 closeout (2026-12-24, local only)

- **Scope:** per-user persistent cart, cash and PromptPay QR checkout, checkout state machine with idempotent retry, localStorage attempt persistence and recovery.
- **Finding fixed: cross-seller replay.** `checkout` looked up `client_request_id` without checking the owner, so another seller who knew a key could receive that order's result. Migration `20260101000400_checkout_replay_ownership.sql` raises `VALIDATION` when the found order belongs to another seller (three lookups, no schema change). Verified by `05_checkout_replay_ownership` (10/10) and a REST check with two seller JWTs (no order data returned).
- **Persistence safety:** a new attempt is saved to localStorage and read back before the RPC is sent; if that fails nothing is sent and the seller sees a recoverable error. Unknown outcomes freeze the cart and allow only a same-key retry.
- **Residual risks:** same-seller replay has no payload fingerprint; PromptPay payment is verified by the seller by hand; Cloud, Staging and Production are unverified (the signup gate and staging checklist A4/A5b are still open); the local database fails 7 baseline pgTAP assertions that assume an empty database (reproduced with the old `checkout`, listed in `ARCHITECTURE.md` section 12), so the full pgTAP suite is not claimed as passing.
- **Evidence:** `npm run check` 27 files / 288 tests; pgTAP 03, 04, 05 pass; checkout-race 6/6, catalog-race 7/7; Storage 41/41, image-race 8/8; browser matrix 360/390/820/1280 px light and dark.

## M5 closeout (2026-12-24, local only)

- **Status:** M5 5A, 5B and 5C: **Complete — Locally Verified**. **Cloud / Staging / Production: Not Verified.** Nothing deployed; migration `20260101000500_qr_management.sql` not applied to Cloud.
- **Gaps closed (5A):** `store-assets` objects could be overwritten in place, a referenced object could be deleted, and `settings.promptpay_qr_url` accepted any string. Now: owner-only insert of `promptpay/<uuid>.webp|jpg`, no UPDATE policy, owner-only delete refused while referenced, bucket WebP/JPEG 1 MiB, CHECK on the setting (one exact legacy value for the local test PNG). Sellers keep read access for checkout; sellers, anonymous users and inactive owners cannot write (47 pgTAP assertions).
- **Owner account (5B):** local-only provisioning script, refuses non-local URLs, creates and promotes only `m5-owner@example.com`, needs the password in `M5_OWNER_PASSWORD` only to create, never prints or stores it. The service-role key stays in a local shell process.
- **UI (5C):** `/settings` and the menu entry are owner-only; this is a courtesy only. Writes are authorized by RLS and Storage policies. Upload is upload, compare-and-set, delete-old, so a failed step never leaves the setting pointing at a missing object or deletes the active QR.
- **Residual risks:** no server-side validation of QR content or bytes (declared Content-Type is trusted; same accepted limit as R17); no real-device scan of a processed QR; PromptPay payment is still confirmed by the seller by hand; the 7 baseline pgTAP failures remain (full suite not claimed as passing); same-seller replay has no payload fingerprint; Cloud signup gate and staging checklist A4/A5b still unverified.
- **Evidence:** `npm run check` (30 files / 314 tests); pgTAP files 03 to 06 pass, `06_qr_management` 47/47; Storage 41/41, image race 8/8; checkout race 6/6, catalog race 7/7; browser matrix 360/390/820/1280 px light and dark; seller redirect from `/settings` verified.


## M6B-1 closeout (2026-12-24, local only)

- **Status:** M6B-1 (multi-store expand): **Complete — Locally Verified**. **Cloud / Staging / Production: Not Verified.** Nothing deployed. Migration `20260101000600_multi_store_expand.sql`; details in `docs/ARCHITECTURE.md` section 13.
- **What changed for security:** two new tables closed to clients (RLS on, no policy, privileges revoked), nullable `store_id` on seven tables, and a temporary `SECURITY DEFINER` trigger that is not executable by clients. Authorization is unchanged: it is still the global `profiles.role` model until M6C.
- **Verified locally:** `authenticated` cannot read or write `stores` / `store_members`, cannot supply `store_id` on a direct insert, and cannot call the trigger function; policies, grants and function bodies are unchanged (hash-compared before and after).
- **Atomicity** was rehearsed on a throwaway copy through the real CLI with a forced failure: nothing remained, the history had no new row, audit triggers stayed enabled, and all data hashes matched the baseline. The rollback script was rehearsed the same way and its guards refused correctly.
- **Residual risks:** (1) `m3-inactive` keeps full access under the old model until M6C, because its global profile is still active; the inactive membership only takes effect at the cutover. (2) Between M6B-1 and M6C-1 a second store must not be created (the trigger would make every old-path insert fail, closed). (3) Local backups contain Auth data and must stay out of Git. (4) The working folder has both `.env` and `.env.local`; a pattern match (contents not read) found a `supabase.co` host string in `.env` and a local URL in `.env.local`. Vite lets `.env.local` override `.env`, but a build made without `.env.local` could target that non-local host. Verify before running anything frontend-related. Cloud migration state is unverified.


## M6B-2 closeout (2026-12-24, local only)

- **Status:** M6B-2 (store-scoped constraints): **Complete — Locally Verified**. **Cloud / Staging / Production: Not Verified.** Nothing deployed. Details: `docs/ARCHITECTURE.md` section 14.
- **Security effect:** the database now refuses cross-store references between categories, products, variants, orders, order items and stock movements (composite foreign keys), and category names / SKUs are unique **per store**. Authorization is unchanged (global role model until M6C); a second store still must not be created before M6C-1.
- **Environment hardening:** local-only commands now reject any non-local Supabase URL by parsed hostname (dev, test, build; only a Vercel build may use a hosted project). The earlier risk "`.env` points at a non-local host" is **closed**: `.env` now holds local values only and the original file was moved outside the repository (outside Git). No value was printed or sent anywhere, and no hosted URL was contacted.
- **Residual risks:** (1) MATCH SIMPLE skips the composite check for a NULL `store_id` until M6C-1 sets NOT NULL (not reachable through client paths). (2) `settings` has no primary key until M6C-1. (3) New embeds between the constrained tables need a relationship hint (`PGRST201`). (4) The preserved original `.env` (outside the repo) contains hosted-project values; keep it out of Git and out of any synced folder. (5) Rehearsal used `psql` autocommit rather than the CLI path; the real apply used the CLI's default local target.

## M6C-1 steps 602 / 603 (2026-12-27, written and rehearsed locally; not applied to the dev database)

- **602:** `store_id` NOT NULL on seven tables, `settings` PRIMARY KEY (`store_id`). Closes the MATCH SIMPLE gap (a NULL `store_id` skipped the composite foreign keys). Precheck lists tables with NULL rows; post-check proves data, policies, function grants and Storage unchanged. `legacy_fill_store` and `settings.id` deliberately stay (see ARCHITECTURE.md section 15).
- **603:** `is_store_member` / `is_store_owner`, definer, empty `search_path`, `auth.uid()` only, fail-closed on NULL / unknown / inactive. EXECUTE: `authenticated` only (default privileges grant `anon`, `authenticated` and `service_role` on new functions; the migration revokes all four and verifies). `store_members` stays unreadable by clients (tested).
- **Residual risks:** (1) nothing calls the helpers until 604, so access is still global; `m3-inactive` keeps old-model access until then. (2) A Store's archive flag is not checked. (3) While `legacy_fill_store` exists, an explicit NULL `store_id` insert is silently filled with the single Store. (4) New functions and tables inherit broad default privileges: every migration must revoke explicitly. (5) `store_members.created_by` is NULL for the five seeded rows (no actor; expected).

## M6C-1 steps 604 / 605 (2026-12-27, written and rehearsed locally; not applied)

- **604:** authorization moves from the global role (`is_active_seller()` / `is_owner()`) to Store membership on every table policy, every RPC and all Storage policies. Not-a-member is `FORBIDDEN`; wrong-Store row ids are `NOT_FOUND`. `store_id` is immutable (column privilege plus trigger that also binds the table owner). `profiles` are visible only to co-members.
- **Grants:** replaced RPCs keep their previous ACL (including `service_role`); new functions are `authenticated` only; the immutability trigger function is revoked from everyone; default privileges re-checked, POSTCHECK asserts exact ACLs and that `anon`/PUBLIC execute nothing.
- **Storage:** new objects only under `<store-id>/...`; an upload needs an existing product/variant (or Owner for QR) in that Store. Orphaned legacy product images and the legacy QR PNG are not deletable through the API.
- **605:** removes `legacy_fill_store` (the last place where a missing `store_id` was silently filled) and `settings.id`. After it a client that forgets `store_id` gets an error, never a default Store.
- **Residual risks:** (1) the 604 frontend and migration must deploy together. (2) Concurrency tests (checkout/adjust/cancel across Stores, Owner-count races) and the Storage/concurrency scripts are not updated or run. (3) The Store's own archive flag is still not checked. (4) A seller may cancel any order of the Store (approved decision), so seller accountability relies on `stock_movements.performed_by`.

## M6C-5 closeout (2026-12-27, written and rehearsed locally on throwaway databases; migration 606 not applied to the dev database)

- **Settings initialisation.** Gap: a new Store had no `settings` row and the QR screen only updates. Fix: `init_store_settings(p_store_id)`, SECURITY DEFINER, empty search_path, `is_store_owner` check first, insert-on-conflict-do-nothing on the primary key. ACL: authenticated only (post-checked in the migration and in pgTAP 13). Tested: Owner creates; repeat and an existing QR path are untouched; Comic Square no-op; Seller, non-member, other Store's Owner, unknown Store, NULL and inactive Owner all `FORBIDDEN`; 8 concurrent sessions give one row and one creator (store-race case 9, 20 rounds, twice).
- **Legacy QR isolation.** Gap (found in M6C-4): any Store could point its own settings row at `promptpay/test-qr.png` and then read Comic Square's object. Fix: the legacy branch of `store_assets_read` also requires the row to be Comic Square's (literal id, verified in migration 600). Tested in pgTAP 13: Comic Square Seller and Owner read it; non-member, inactive member, inactive profile and another Store that references the same path do not; Sellers cannot write or delete QR objects; Owners write only under their own prefix; nobody can delete the referenced legacy object; Store-prefixed objects stay isolated. Suite 12 and 06 expectations that assumed the old behaviour were changed accordingly. Not tested: the real Storage HTTP API (not run in this milestone).
- **Store hold during a sale.** Gap: a membership revoked mid-sale could, after the `my_stores()` refresh, move the gate to another Store. Fix: `holdDuringSale`. Tested as a pure function for idle, submitting, awaiting QR, lost connection and same-key retry phases (UI logic, no database). The database side (a revoked member cannot checkout, adjust stock or preview; `my_stores()` drops the Store) is pgTAP 13. Not tested: the gate's React state and banner rendering (no DOM test runtime; verified only that the gate still renders on the server).
- **Remaining limitations.** The last-active-Owner guard (610, `keep_last_owner`) was rehearsed on a throwaway database (not applied to dev); it counts active memberships only. An unconfirmed sale of a revoked member cannot be resolved by that member (no abandon by design). The CHECK still lets any Store name the legacy value. A Store's archive flag is not part of membership checks. Two-tab remembered-Store behaviour is unchanged.

## M6C-6 closeout (2026-12-27, written and rehearsed locally on a throwaway Postgres container; migration 607 not applied to the dev database)

- **Archived Store gap.** Cause: `stores.is_active` existed but nothing read it (603 said so) and no client could change it, so an archived Store stayed fully operational for members. Fix: one authoritative BEFORE INSERT/UPDATE trigger (`require_store_active`, SECURITY DEFINER, empty search_path, FOR SHARE on the stores row, not callable by clients) on the seven Store tables, raising `STORE_ARCHIVED`; reads untouched. Cancel / stock restore are blocked while archived (decision). `set_store_active` is Owner-of-that-Store only. Tests: pgTAP 14 (active Store works; checkout, stock, product create, product / variant toggles, cancel, direct category / variant / settings writes and `init_store_settings` are refused; history readable by members only; Owner archives / unarchives, Seller, non-member, inactive member and other-Store Owner refused; idempotent) plus store-race 10 and 11 (archive racing 3 checkouts and 2 stock adjustments; archive / unarchive flipping against checkouts; every write either committed first or got `STORE_ARCHIVED`, orders = successful checkouts, stock = movements, no sneak-in after the archive). The interleaving itself is not controllable from the client, so those runs show consistency under contention, not that every ordering was hit.
- **Unresolved-sale gap.** Cause: attempts exist only on the device; a revoked member's lookup / retry is refused before anything is read, and there was no way to leave "unconfirmed" except a server answer. Fix (decided with the owner): no new tables; Option B (re-add + same key) as designed; read-only `find_order_by_request_key` (own sales for members, any sale for Owners, same-Store only); a guarded discard (superseded in M6C-7: see the next item). pgTAP 14 covers revoked-member refusals (retry, PromptPay confirmation, read-back), re-add + same key returning the SAME order with one stock deduction, lookup visibility and cross-Store refusal. UI tests (mocked server) cover too-soon, none, exists, uncertain, changed owner and the `STORE_ARCHIVED` retry classification.
- **M6C-8 findings addressed in 609 (NOT yet run against a database; see the milestone report).** P2-2 arbitrary tombstones: registration first, first-come ownership, composite FK from tombstone to registration, cap 20 open per seller, lazy 7-day purge of open ones (residual: a seller can still create up to 20 open registrations and unlimited tombstones for keys they registered, bounded by the cap only while the registrations stay open; finished and tombstoned rows are permanent). P2-1 Storage: write policies check the Store is active; reads untouched. P3-1: both rollbacks take ACCESS EXCLUSIVE before the check. P3-2: `ISOLATION_UNSUPPORTED` guard before any write. P3-5: a server-confirmed discard clears that attempt's saved copy even if the screen changed. Still open: privileged roles can disable triggers; tombstones are never purged; registration adds a round trip to every sale.
- **Discard race (M6C-7, migration 608).** Cause: the M6C-6 discard trusted a two-minute delay plus a read-back; a client timeout does not cancel the server transaction, so a checkout could commit after the client concluded "no order" (the sale would exist unknown to the device). Fix: server-side tombstone `discarded_attempts` + per-key advisory lock taken by BEFORE INSERT triggers on both tables (see ARCHITECTURE M6C-7). Authorization: SECURITY DEFINER, empty search_path, executable by `authenticated` only (not PUBLIC, anon or service_role); active membership of that Store, and the attempt must belong to the caller (Owners get no override; another seller's or Store's key = generic `VALIDATION`, not a disclosure); no client grants on the table (RLS on, no policies); trigger and lock helpers not callable; tombstones immutable. Revocation: a revoked member can neither retry, discard nor read back (`FORBIDDEN`); re-adding restores recovery with the original key, discarded stays discarded. Archived Stores: discard allowed (no business data written), checkout refused. Tests: pgTAP 15 (46) plus attempt-race.mjs (13, separate connections incl. deterministic hold-checkout-open and hold-discard-open cases, 200 randomized rounds, lost connection before/after commit, revocation, archive, cross-Store and cross-seller). Retry policy in the test scripts: only 40001/40P01 with the same key, bounded.
- **Remaining limitations.** Member management and the Owner-count guard exist at the database level only (610, rehearsed on a throwaway database, not applied to dev); no UI. Discard: validation errors may be reported before `ATTEMPT_DISCARDED`; tombstones never purged; no Owner override; no admin audit of discards beyond the tombstone row; no Owner lookup UI. No audit columns for who archived a Store. The gate's React state and the archived banner / fieldset are exercised only by static renders (no DOM runtime). The Dev stack was stopped during this milestone, so the Dev read-only check could not be repeated.
