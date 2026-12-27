# Comic Square POS: Architecture (v3, approved)

Status: approved design, M0 and M1 complete and hardened (196 pgTAP assertions + 13 concurrency tests pass locally, nothing pushed to Cloud), M2 (auth + sign-in UI) closed locally (final review passed; Cloud signup gate still unverified), M3 (products + inventory) built and verified locally (see section 11 and docs/M3-PLAN.md). M3b (product and variant images) is **Completed — Locally Verified (2026-12-24)** (docs/PRODUCT-IMAGES-PLAN.md section 17: storage negative controls, M2/M3 regression, 256 pgTAP, 41 Storage API, 13 concurrency, 132 Vitest, 36 browser checks on a clean database); nothing pushed to Cloud. Update this file whenever a decision changes.
Visual design: see [DESIGN.md](DESIGN.md) (Lavender Dream), the main design reference.

## 1. Scope and business rules

Web POS (responsive PWA) for a comic-event merchandise booth. Several sellers use different devices against one shared catalog and inventory. PostgreSQL is the source of truth for prices, stock and completed sales.

Rules that shape everything:
- Every product has at least one variant. A variant owns SKU, price and stock.
- Inactive products never appear in POS selection.
- Stock never goes negative. A cart reserves nothing. Stock and prices are re-validated at checkout.
- Checkout and cancellation are atomic database operations. Checkout is idempotent.
- Order items snapshot product name, variant name, SKU and unit price.
- A cancellation needs a reason and restores stock exactly once.
- QR payment is verified manually by the seller. No bank integration. No receipts.
- THB only. Money is **integer satang** (`bigint`; 1 THB = 100 satang). `THB` formatting happens only in the presentation layer.
- No offline checkout. No offline queue. Cached browsing and a persisted cart are allowed.

## 2. Permission matrix

| Capability | owner | seller | anon |
|---|---|---|---|
| Products, variants, categories: create, edit, activate | yes | yes | no |
| Adjust stock, view movements | yes | yes | no |
| Checkout, view all orders, cancel any order | yes | yes | no |
| View profiles and settings | yes | yes | no |
| **Update PromptPay QR / store settings** | **yes** | **no** | no |
| Create, deactivate sellers, change roles | Supabase Dashboard only (service role, never in app code) | no | no |

There are two roles, `owner` and `seller`, in `profiles.role`. There is no RBAC framework. Operational permissions are identical for both. Only settings differ.

**Enforcement is database-side:** RLS, column grants and `SECURITY DEFINER` RPCs. The UI hides the Settings screen from sellers as a convenience only.

## 3. Identity and provisioning

- Public sign-up is disabled in Supabase Auth. Anonymous sign-ins are disabled.
- The owner creates seller accounts in the Supabase Dashboard.
- Every auth user gets a profile through a trigger `on auth.users insert`: `role='seller'`, `is_active=true`, `display_name` taken from user metadata or the email prefix. `profiles.id` is the auth user id.
- **No profile or `is_active=false` means no access.** Every policy and RPC starts with `is_active_seller()`, so a stray auth user without a profile can do nothing.
- Owner bootstrap is a one-time privileged SQL statement run in the Dashboard SQL Editor (role `postgres`). Exact steps and the Cloud deployment checklist: `docs/OPERATIONS.md`. Clients cannot do it: `authenticated` has no INSERT on `profiles` and no UPDATE on `role` or `is_active` (pgTAP-verified).
- Deactivation is `update profiles set is_active=false`, done in the Dashboard.
- `seller_id`, `performed_by`, `created_by`, `updated_by` and `cancelled_by` are always set from `auth.uid()` inside triggers or RPCs. A client-sent value is ignored or rejected.
- Sellers have no UPDATE grant on `role` or `is_active`. They may update only their own `display_name`.
- Residual risk: `is_active` defaults to true, so the "sign-up disabled" setting is the gate. M2 adds a verification script that calls the signup endpoint with the anon key and expects failure.

The Lavender Dream design says "no login screens, sellers tap their profile". That is superseded by the approved Supabase Auth decision. Each device signs in once with a long-lived session. The sign-in screen is styled in the same system. A "Switch seller" action signs out and returns to sign-in.

## 4. Architecture

```
Presentation   components, pages        (React, Tailwind, shadcn)
Application    feature hooks            (TanStack Query, Zustand cart)
Domain         pure TS                  (cart math, money, checkout state machine, error codes)
Infrastructure features/*/api/*.ts      (the only code importing supabase-js) -> Postgres tables + RPCs
```

- The Supabase SDK is imported only from `features/*/api/` and `shared/lib/supabase.ts` (lint enforced). Domain files may not import React, Supabase, TanStack or Zustand (lint enforced).
- Critical writes happen only in `SECURITY DEFINER` Postgres functions with `set search_path = ''`.
- Realtime only invalidates TanStack Query caches. It never patches state from event payloads.
- Types come from `supabase gen types` plus Zod parsing of RPC responses at the boundary.
- Client cart math is for display only. The server recomputes everything.

### Folder structure

```
src/
  app/                 providers, shell, routing (when added)
  features/
    auth/  sellers/  products/  inventory/  cart/  checkout/  orders/  dashboard/  settings/
      (each: components/ hooks/ api/ domain/ schemas/ index.ts)
  shared/
    ui/                shadcn components
    lib/               supabase.ts, money.ts, env.ts, utils.ts
    hooks/
supabase/migrations/   schema, RLS, functions
supabase/tests/        pgTAP
docs/
```

A feature imports `shared/` and other features only through their `index.ts`.

## 5. Schema

All ids are `uuid`. Money columns are `bigint` with `CHECK (>= 0)` and a `_satang` suffix.

| Table | Columns |
|---|---|
| profiles | `id` (FK auth.users), `display_name`, `role` (`owner`/`seller`), `is_active`, `created_at` |
| categories | `id`, `name` unique, `is_active`, audit cols |
| products | `id`, `category_id`, `name`, `description`, `is_active`, audit cols; **M3b: `image_path` nullable** |
| product_variants | `id`, `product_id`, `name`, `sku` unique, `price_satang`, `stock` (`CHECK >= 0`), `is_active`, audit cols; **M3b: `image_path` nullable** |
| orders | `id`, `order_no`, `seller_id`, `client_request_id` unique, `status` (`completed`/`cancelled`), `payment_method` (`cash`/`promptpay_qr`), `subtotal_satang`, `total_satang`, `cash_received_satang`, `change_given_satang`, `cancel_reason`, `cancelled_by`, `cancelled_at`, `created_at` |
| order_items | `id`, `order_id`, `variant_id`, `product_name`, `variant_name`, `sku`, `unit_price_satang`, `quantity` (`> 0`), `line_total_satang` |
| stock_movements | `id`, `variant_id`, `type`, `delta`, `stock_before`, `stock_after`, `order_item_id`, `reason`, `performed_by`, `created_at` |
| settings | single row: `promptpay_qr_url`, `updated_by`, `updated_at` |

- Audit cols are `created_by`, `created_at`, `updated_by`, `updated_at`, filled by a trigger from `auth.uid()`.
- Orders check: `status='cancelled'` requires `cancel_reason`, `cancelled_by` and `cancelled_at`. Cash orders require `cash_received_satang >= total_satang`. `total_satang = subtotal_satang` for now (no discounts).
- Partial unique index on `stock_movements(order_item_id) WHERE type='cancel_restore'`.
- Indexes: `orders(created_at desc)`, `orders(seller_id, created_at desc)`, `order_items(order_id)`, `stock_movements(variant_id, created_at desc)`, `product_variants(product_id)`.
- FKs from history tables use `ON DELETE RESTRICT`. Nothing is hard-deleted.
- `bigint` arrives in JS as `number` and is exact up to 2^53 satang. The Zod `satang` schema requires a safe non-negative integer.

## 6. RLS and grants

- `anon`: no grants on anything.
- Helpers (`SECURITY DEFINER`, `STABLE`, `search_path=''`): `is_active_seller()` and `is_owner()` (active and role = owner).
- **categories, products, product_variants:** SELECT for `is_active_seller()`. No DELETE. Categories: INSERT/UPDATE of `name`, `is_active`. Products: UPDATE of `category_id`, `name`, `description` only; **no direct INSERT** (table and column privileges both revoked) and no direct `is_active` write. Variants: INSERT of `product_id`, `name`, `sku`, `price_satang` (stock starts at 0, new variants are active), UPDATE of `name`, `sku`, `price_satang`; **`is_active` and `stock` are not writable**. Stock goes through `adjust_stock` / `create_product`, activation through `set_variant_active` / `set_product_active`.
- **Catalog integrity (M3 migration `20260101000200`):** unique indexes on `upper(btrim(sku))` and `lower(btrim(name))` (categories); trigger `category_active` rejects putting a product into an inactive category (`CATEGORY_INACTIVE`) only when the category is set or changed, so existing products keep theirs; invariant *an active product has at least one active variant*, enforced by the two `set_*_active` RPCs which lock the parent product row first.
- **orders, order_items, stock_movements:** SELECT for `is_active_seller()`. No INSERT, UPDATE or DELETE grants. Only RPCs write.
- **profiles:** SELECT of all rows for `is_active_seller()` (historic sellers must resolve to names). UPDATE grant only on `display_name`, with a policy `id = auth.uid()`.
- **settings:** SELECT for `is_active_seller()`. INSERT, UPDATE, DELETE only `WITH CHECK (is_owner())`.
- **Storage bucket for the QR image (`store-assets`):** private; read for active sellers, write for the owner only (same helper). Unchanged by M3b. **Since M5A (local):** WebP/JPEG only, 1 MiB; INSERT is owner-only and only for `promptpay/<uuid>.webp|jpg`; no UPDATE policy (objects are immutable); DELETE is owner-only and refused while `settings.promptpay_qr_url` points at the object. `settings.promptpay_qr_url` has a CHECK: NULL, `promptpay/<uuid>.webp|jpg`, or the exact legacy local value `promptpay/test-qr.png`. Sellers keep read access (checkout signs the URL).
- Realtime publications cover products, product_variants and categories. Realtime respects RLS.

### Product and variant images (M3b, Completed — Locally Verified 2026-12-24, see PRODUCT-IMAGES-PLAN section 17)

Details and the implementation checklist: [PRODUCT-IMAGES-PLAN.md](PRODUCT-IMAGES-PLAN.md).

- **Bucket `product-images`** (separate from `store-assets`): **public read**, 1 MiB limit, MIME `image/webp` and `image/jpeg`. Only active authenticated sellers can INSERT and DELETE objects, and only under `products/<existing product id>/` or `variants/<existing variant id>/`. DELETE is refused by policy while any product or variant row references the path. **No UPDATE policy**: objects are immutable, every upload gets a new UUID name. Anonymous users can fetch a known URL but cannot list, upload or delete. Nothing sensitive is stored here; the PromptPay QR stays in the private `store-assets`.
- **Columns:** `products.image_path` and `product_variants.image_path` (nullable text, relative path only). A CHECK ties each path to its own row. Sellers get UPDATE on that one column; no other grant changes. `create_product` is unchanged.
- **URL resolution:** the app builds `<VITE_SUPABASE_URL>/storage/v1/object/public/product-images/<image_path>` as a pure string; a broken file falls back to the placeholder.
- **Fallback rule (one domain function):** variant image, else product image, else placeholder. Variants without their own image share the product image. Removing a product image clears only `products.image_path`; variant images are never touched.
- **Upload rules:** choosing a file is local only; upload happens only on explicit Save; cancel before Save creates no object; a late upload response cannot attach after cancel. One 640 px WebP (JPEG fallback) rendition, no thumbnails. Dimension validation is client-side only (accepted limitation).

## 7. Transaction flows

All RPCs: first check `is_active_seller()`, take the actor from `auth.uid()`, raise errors with stable codes (`OUT_OF_STOCK`, `PRICE_CHANGED`, `PRODUCT_INACTIVE`, `ALREADY_CANCELLED`, `INSUFFICIENT_CASH`, `REASON_REQUIRED`, `VALIDATION`).

**`preview_checkout(items)`:** read-only. Shares a SQL helper `price_cart(items)` with `checkout`. Returns server-computed total in satang and per-line problems. The UI calls it when the seller taps Charge. For QR, the amount shown beside the QR is this server total.

**`checkout(client_request_id, items, payment_method, cash_received_satang, expected_total_satang)`:**
1. If an order with this `client_request_id` exists, return it.
2. Validate items (non-empty, quantity > 0, merge duplicates), then lock variants `ORDER BY id FOR UPDATE`.
3. `price_cart`: reject inactive or missing variants and products, reject stock below quantity, compute lines and total in satang from database prices.
4. If `expected_total_satang` differs, raise `PRICE_CHANGED`. For cash, require `cash_received >= total` and compute change.
5. Insert order and items with snapshots, decrement stock, insert `sale` movements.
6. One transaction, so any failure leaves nothing. If two requests share a key, the loser catches `unique_violation` and returns the winner's order.

**QR payment (UI-only pending):** the dialog is a state machine `reviewing → awaiting_qr_payment → submitting → completed | failed`. While awaiting, nothing exists in the database. The screen shows the QR, the server-computed amount, and the warning "Not verified automatically. Check your banking app before confirming." Only the seller's "Payment received" tap calls `checkout`.

**Consistency guarantees (the four pre-implementation requirements):**
1. *QR confirmation and order creation cannot diverge:* the order, items, payment fields and stock deduction are written in one RPC transaction. A pending QR has no database presence. A lost response is safe, because the retry reuses the same `client_request_id`.
2. *Money:* `bigint` satang everywhere in the database. Integer satang in TS. Display formatting only in `shared/lib/money.ts`. No floats in calculations. Non-negative integer checks in SQL (`CHECK`) and in Zod.
3. *Seller identity:* `seller_id` comes only from `auth.uid()`. Clients cannot supply it. Every access requires an active profile linked to an auth user.
4. *Owner-only settings:* settings writes need `is_owner()` in RLS. Sellers have no way to write settings, including through direct API calls. A pgTAP test proves it.

**Customer paid, but seller has not confirmed (or checkout fails after payment):**
- The cart is persisted, so a refresh or dead battery loses nothing.
- The idempotency key is persisted with the cart and regenerated only when the cart contents change. Re-opening Charge and confirming therefore cannot produce a duplicate order if an earlier confirm actually succeeded.
- If checkout fails with `OUT_OF_STOCK` or `PRICE_CHANGED` after the customer has paid, the failure screen says so plainly. The seller can edit the cart and confirm again, or refund manually outside the POS. Nothing is partially written.
- Because the amount is shown from `preview_checkout`, the window for this is the time between preview and confirmation. It cannot be removed without reserving stock.

**`cancel_order(order_id, reason)`:** requires a non-empty trimmed reason. Lock the order `FOR UPDATE`. If status is not `completed`, raise `ALREADY_CANCELLED`. Lock item variants in sorted order. Add quantities back and insert `cancel_restore` movements linked by `order_item_id` (the unique index is the last line of defence). Set status, `cancelled_by`, `cancelled_at`, `cancel_reason`. Items are kept.

**`adjust_stock(variant_id, mode, quantity, reason)`:** reason required. Lock the row. Add `+q`, Remove `-q`, Set `=q`. Reject a negative result. Insert a movement with the signed `delta`, `stock_before`, `stock_after`, `performed_by`.

**`create_product(product, variants[])`:** atomic. Requires at least one variant and at least one active variant (optional per-variant `is_active`; otherwise `VALIDATION`, nothing written). The only way to create a product. Initial stock is written as `initial` movements with a reason.

**`set_variant_active(variant_id, active)` / `set_product_active(product_id, active)`:** lock the product row, then change the flag. Deactivating the last active variant of an active product raises `LAST_ACTIVE_VARIANT`; activating a product with no active variant raises `NO_ACTIVE_VARIANT`. Deactivating a product is always allowed. Codes: `FORBIDDEN`, `VALIDATION`, `NOT_FOUND`.

**`dashboard_summary(from, to, seller_id?)`:** store-wide revenue, order count, units sold. Cancelled orders are counted separately and excluded from revenue. Includes a per-seller breakdown and low-stock list. Day boundaries use `Asia/Bangkok`.

## 8. Offline and PWA

- Service worker caches the app shell. Cached catalog is persisted with TanStack Query persistence (queries only, never orders or mutations) and cleared on sign-out. Cached prices show "last updated".
- The cart is persisted by Zustand (`{variantId, qty}` only) under a per-user key (`bubblion:cart:v1:<uid>`), kept across refresh, not shown to another account after an account switch, and revalidated against the database on load.
- `useOnlineStatus` shows an offline banner. `navigator.onLine` can lie, so request failures are always treated as failures.
- **TanStack Query pauses mutations offline and resumes them on reconnect by default. That is an offline queue.** The query client sets `networkMode: 'always'` for mutations, mutations are never persisted, and a unit test pins this.
- Checkout, cancel, stock adjustment and product creation are disabled while offline.

## 8b. Environments (Supabase Cloud in production)

**Production is Supabase Cloud** (managed Postgres, Auth, Realtime, Storage). Nothing is self-hosted and there are no extra backend servers: the SPA on Vercel talks directly to Supabase with the anon key, and all rules live in SQL (RLS and RPCs).

| | Local development / tests | Production |
|---|---|---|
| Backend | Local Supabase (Supabase CLI + Docker), throwaway | Supabase Cloud project |
| Purpose | Develop and test migrations, pgTAP, seed data | Real booth data |
| Frontend config | `.env.local` (local URL + local anon key) | Vercel env vars (cloud URL + cloud anon key) |
| Data | Seed data, reset freely (`supabase db reset`) | Never reset; schema changes only via reviewed migrations |

Rules:
1. Migrations in `supabase/migrations/` are the only way the schema changes. Test them locally (`supabase db reset`, `supabase test db`) before `supabase db push` to Cloud. No editing the production schema in the dashboard.
2. Types are generated with `supabase gen types typescript` from the migrated schema and committed.
3. Frontend env vars are only `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`, separate per environment. `.env*` files are git-ignored except `.env.example` (placeholders only).
4. The service-role key and database password never appear in the frontend, in the repo, or in Vercel's frontend env vars. The CLI uses `supabase login` and `supabase link`; CI secrets (if added later) live in the CI secret store.
5. Owner account provisioning and the sign-up-disabled setting are configured in the Cloud dashboard (see section 3); local `supabase/config.toml` mirrors the sign-up-disabled setting so tests match production.

## 9. Design system

Lavender Dream (see DESIGN.md): glass surfaces for navigation and floating panels, solid surfaces for prices, stock, tables and inputs. Fonts Nunito and Commissioner (self-hosted via fontsource, no CDN). Tokens map onto the shadcn CSS variables in `src/index.css` for light and dark modes. Mobile has 44px touch targets and a bottom nav. Tablet adds a rail and a persistent cart panel.

## 10. Design decisions

| Decision | Reason | Alternative | Trade-off |
|---|---|---|---|
| Writes only through RPCs | Atomicity, server authority | Edge Functions | Rules live in SQL, so tests must live there too |
| Light layering, no repository interfaces | KISS, no planned backend swap | Ports and adapters | Less swappable, but infrastructure imports are lint-confined |
| Supabase Auth per seller, `owner`/`seller` roles | Real identity and audit | PIN picker | One login per person |
| UI-only pending QR | No reservations, no cleanup | Pending order rows | A paid customer can hit a late failure (mitigated above) |
| Integer satang | Exact, no JS float drift | `numeric(12,2)` | Needs a format helper |
| Dashboard provisioning, no invite UI | No service-role key in any app | Edge Function | Manual owner steps |
| Last-editor audit only | YAGNI | Audit log table | No field-level history |
| Last-write-wins edits | Rare at a booth | `updated_at` optimistic lock | Silent overwrite possible |
| Concurrency scripts need an explicit disposable `DB_URL` | A default could point at the dev database | Default URL | One more env var to type |

## 11. Roadmap

| M | Scope | Done when |
|---|---|---|
| M0 | Scaffold, strict TS, lint boundaries, Tailwind + shadcn, tokens, theme toggle, CI, money helper + tests | `npm run check` passes, empty app themed |
| M1 | Schema, constraints, RLS, grants, triggers, helpers, seed, generated types (migrations tested locally, then pushed to Cloud) | pgTAP proves RLS and grants |
| M1b | Staging gate: separate Cloud Staging project, signup probe, migrations, RLS/RPC/Realtime checks, smoke tests S1–S8, Cloud concurrency script (anon key + two users), CI job for `db reset` + pgTAP + concurrency (see `docs/STAGING-DEPLOYMENT.md`) | Evidence log filled; gate to any Production push. Frontend M2+ can proceed against local meanwhile |
| M2 (**closed locally 2026-12-23**) | Auth config, sign-in, session, guard, OPERATIONS.md, signup verification script | Invited seller signs in, signup rejected. **Done locally**: email/password sign-in (`features/auth`), persisted session, `AuthGate` (inactive = no profile row = "Account not active"), Switch seller = local sign-out + query cache clear. `npm run verify:signup` passes locally. **Cloud signup gate unverified** (see SECURITY-REVIEW M2 section). Frontend env is `VITE_SUPABASE_URL` + `VITE_SUPABASE_PUBLISHABLE_KEY`; the build aborts if either is missing. Register UI is a placeholder until M3/M4 |
| M3 (**built and verified locally 2026-12-23**) | Products, variants, categories, `create_product`, `adjust_stock`, movements, `set_*_active`, case-insensitive uniqueness, react-router shell | Audit fields correct. **Done locally**: `/stock` list with search, category and stock filters; add/edit product (simple and multi-variant, per-variant saves); categories; Adjust and History dialogs with URL state (`?adjust=`, `?history=`); latest-50 history. Not on Cloud. Details and test evidence: `docs/M3-PLAN.md` |
| M3b (**Completed — Locally Verified 2026-12-24; local only, not on Cloud or Production**) | Product and variant images: public `product-images` bucket, `image_path` columns, seller-only upload/delete policies, one 640 px WebP rendition, explicit-Save upload flow, variant-then-product-then-placeholder fallback, manual orphan report. Must be complete before M4. Plan and results: `docs/PRODUCT-IMAGES-PLAN.md` | pgTAP, Storage API, concurrency, Vitest and browser tests pass locally; docs updated. Storage negative controls, M2/M3 regression, types check and the browser script pass on a clean database. **Done locally**; Cloud, real devices and light mode unverified |
| M4 (**Completed — Locally Verified 2026-12-24; local only, not verified on Cloud, Staging or Production**) | POS screen, persisted per-user cart, online status. Delivered: product browsing and catalog integration; per-user persistent cart; cash checkout; PromptPay QR checkout with manual seller confirmation (private signed QR URL, never auto-verified); checkout state machine and idempotent retry (write-ahead attempt in localStorage, unconfirmed state, same-key retry only); cross-seller checkout replay ownership protection (migration `20260101000400_checkout_replay_ownership.sql`); localStorage attempt persistence and recovery (nothing is sent if the attempt cannot be saved); final integration and regression verification | Cart survives refresh, offline blocks writes. **Done locally**: results and limitations in section 12 and `docs/SECURITY-REVIEW.md` (M4 closeout). Cloud, Staging, Production and real devices unverified |
| M5 (**5A, 5B and 5C: Complete — Locally Verified 2026-12-24; Cloud / Staging / Production: Not Verified**) | Owner-only PromptPay QR management. `preview_checkout`, `checkout` and the cash and QR flow were already delivered in M4. **5A** database and Storage security (migration `20260101000500_qr_management.sql`, `06_qr_management.test.sql`). **5B** local Owner provisioning (`supabase/tests/provision-local-owner.mjs`, `docs/OPERATIONS.md`). **5C** owner-only `/settings` page: view, upload, replace and remove the QR. QR image management only: no dynamic-amount PromptPay QR, no automatic payment verification, no payment gateway | Policies, concurrency and idempotency tests pass locally; owner can manage the QR, sellers cannot. **Done locally**: results and limitations in section 12 and `docs/SECURITY-REVIEW.md` (M5 closeout). Not applied to Cloud; real-device QR scanning not done |
| M6 | Orders list with seller filter, detail, `cancel_order` | Double cancel restores once |
| M7 | Realtime sync. **Prerequisite: change `dashboard_summary` low-stock threshold from 5 to 3 (app-wide threshold is 3)** | Two devices stay in sync |
| M8 | Dashboard, PWA, accessibility and responsive review | Phase 6 review closed |

## 12. Automated tests

Related: `docs/SECURITY-REVIEW.md` (locking strategy, findings, unresolved risks) and `docs/OPERATIONS.md` (owner bootstrap, Cloud checklist).

Run order: `npm run db:reset`, `npm run db:test`, `npm run db:test:concurrency` (local stack only; the concurrency script refuses non-local URLs).

- **pgTAP, `supabase/tests/database/`** (313 assertions in 6 files after M5A, 266 in 5 files after M4; **the full suite does not pass on the current local database: 7 baseline failures, see "M4 final results" below**. The 256 count and the clean 256/256 run below were M3b on a freshly reset database; `04_product_images.test.sql` adds 60 for M3b: `image_path` CHECKs and grants, bucket config, storage policies (insert, delete, no update, anon), variant images untouched when the product image is cleared, and closeout negative controls that delete **unreferenced** objects as anon, inactive seller and non-owner, with a positive control; earlier files total 196; `03_catalog.test.sql` adds 72 for M3: case-insensitive uniqueness, product INSERT privilege on both paths, `is_active` grants, inactive category, last-active-variant, `create_product` invariants, direct update permissions, inactive seller): `01_pos.test.sql` covers the core flows. `02_rpcs_security.test.sql` covers the structural security checks (function EXECUTE matrix, `search_path` on every SECURITY DEFINER function, RLS on every table, no anon/delete/stock/role grants, realtime publication, private bucket), `adjust_stock` add/set/remove and guards, `create_product` (multi-variant, atomicity, `DUPLICATE_SKU`, `VALIDATION`), the QR checkout flow (no order before confirmation, atomic success, no partial records on failure, replay), `dashboard_summary` around Bangkok midnight under different session time zones, owner-only QR settings and storage, and every RPC against an inactive seller and an inactive owner.
- **Storage API, `supabase/tests/storage/product-images.mjs` + `concurrency/image-race.mjs`** (`npm run db:test:storage`, 41 tests + 8 race rounds, local only): real JWTs through the Storage API. Insert, move, copy, delete and list rules for active seller, inactive seller (valid JWT), anonymous and owner; referenced objects survive delete; store-assets regression; two sellers replacing one image. Policy mutation results are in PRODUCT-IMAGES-PLAN section 17.2.
- **Concurrency, `catalog-race.mjs`** (7 tests): two sessions deactivating two variants (50 rounds), product-lock wait proof, product activation vs variant deactivation (50 rounds), case-variant SKUs created at once (30 rounds), 10 sessions removing stock, category deactivation vs `create_product`, global invariants. Negative control: without the product lock the first test fails.
- **Concurrency, `supabase/tests/concurrency/checkout-race.mjs`** (6 tests, real separate connections): last unit contested by two sellers (50 rounds), deterministic lock-wait proof, 10 sellers on stock 3, same `client_request_id` sent twice at once, opposite line order (deadlock check), global invariants. Negative control: with the `FOR UPDATE` removed the tests fail.
- **Vitest, 314 tests in 30 files after M5C (288 in 27 files after M4). The list below describes the earlier pure-domain set; M4 added checkout rules, state machine, stores, view and promptpay tests, and M5C added QR settings, image-pipeline and visibility tests:** money format/parse, cart math, checkout state machine, error-code mapping (sign-in and catalog), query client has no auto-resuming mutations, StockBadge, product summary / filters / category options, variant and product form parsing, create-product payload, stock adjustment rules, movement labels.
- **M4 final results (2026-12-24, local only; Cloud, Staging and Production not touched or verified):**
  - `npm run check`: lint clean, typecheck clean, **27 files / 288 tests passed**, build passed.
  - Full pgTAP (5 files, **266 assertions): FAIL with 7 baseline failures. The full suite is not claimed as passing.** Files `03_catalog`, `04_product_images` and `05_checkout_replay_ownership` pass. The failures are `01_pos` tests 1, 11, 21, 23, 24, 26 and `02_rpcs_security` test 83.
  - The seven failures come from assertions that assume an empty database (3 profiles, QR setting null, exactly 1 order, revenue 0, unordered `cancel_order((select id ... limit 1))`, 1 `store-assets` object). The local database holds extra seeded users, sales and a test QR. They were **reproduced with the old `checkout` function** swapped in, so they are not caused by the replay ownership migration. No new failure was introduced. A clean `db:reset` run is deferred (it needs approval and would delete local test data).
  - `05_checkout_replay_ownership`: 10/10 (2 of 10 failed before the migration).
  - Concurrency: checkout-race 6/6, catalog-race 7/7. Storage API product-images 41/41, image-race 8/8 rounds.
  - Browser (headless Chrome): 360, 390, 820 and 1280 px, light and dark, cash and PromptPay views: no horizontal overflow, no touch target under 44 px. Completed sales were exercised at 390 px light only. Rapid account switching is covered by unit tests only.
  - Direct REST checks with seller JWTs: another seller's key replay is refused with `VALIDATION` and no order data; anonymous checkout 401; direct order insert and stock update refused; non-owner settings update affects 0 rows.
- **M4 known limitations and deferred items:**
  - PromptPay QR upload UI was not implemented in M4. It was added in M5C (below); QR management stays owner-only and sellers only read the QR through a signed URL.
  - The local seeded `m3-owner` account has the `seller` role, so the owner QR path was tested with a service-role script outside the repo.
  - The checkout dialog scrolls on smaller phones.
  - Same-seller replay does not validate a payload fingerprint: the same key with different items returns the original order.
  - If localStorage is unavailable the cart falls back to memory only, and checkout refuses to send a new attempt.
  - `CheckoutView` refactor is deferred and not required for M4.
  - `dashboard_summary` low-stock threshold must change from 5 to 3 before M7.
  - The Cloud signup gate and staging checklist A4/A5b remain unverified.
- **M5 final results (2026-12-24, local only; Cloud, Staging and Production not touched or verified):**
  - **5A database and Storage:** `06_qr_management.test.sql` 47/47. Full pgTAP is **313 assertions and still FAILS with the same 7 baseline failures** (`01_pos` 1, 11, 21, 23, 24, 26; `02_rpcs_security` 83); files 03 to 06 pass. The full suite is not claimed as passing. Existing assertions were changed only where policy behaviour intentionally changed (QR paths, `store-assets` policy count 4 to 3).
  - **5B Owner provisioning:** `m5-owner@example.com` created locally (active `owner`); other profiles unchanged; script is local-only, idempotent, and needs `M5_OWNER_PASSWORD` only to create.
  - **5C UI:** `npm run check` passed (oxlint, `tsc -b`, 30 files / 314 tests, build). Storage API 41/41, image race 8/8, checkout race 6/6, catalog race 7/7. Re-run for this closeout: Vitest 314/314, `tsc -b` and oxlint clean.
  - **5C browser (headless Chrome, real local stack):** owner page at 360, 390, 820, 1280 px in light and dark (8 combinations): no horizontal overflow, no touch target under 44 px. Owner flows at 390 px: fake JPEG and PNG rejected; JPEG upload, then WebP replacement (previous object deleted each time); "Keep QR" kept the QR; confirmed removal cleared the setting and deleted the object; dark-mode preview and confirm dialog checked. Seller: `/settings` redirects to `/`, no Settings menu entry.
  - **Checkout regression (no sale placed):** existing QR loaded; the replacement loaded through a signed URL; after removal checkout showed the not-configured message.
  - **Not exercised in a browser (unit tests only):** real offline, expired signed URL, Storage failure, real concurrent replacement. Preview and confirm states were not captured at every viewport; the light-mode empty state at 390 px was not exercised.
  - **Data after testing:** setting restored to `promptpay/test-qr.png`; `store-assets` holds only that object; 6 orders, stock and profiles unchanged. `settings.updated_at` and `updated_by` changed and could not be restored (audit trigger). The owner browser session used a local admin magic link; no credential was changed.
- **M5C design (owner-only `/settings`, account-menu entry for owners):** reuses the M3b image pipeline (pick, validate, resize to 640 px and 1 MiB, save with compare-and-set). Save: upload `promptpay/<uuid>.webp|jpg` (never overwritten), compare-and-set `settings.promptpay_qr_url` against the value loaded, then delete the previous object only after that succeeds. Remove: clear the setting (compare-and-set), then delete the object. A stale or concurrent replacement is rejected and removes only its own new object. The settings query is invalidated after save and remove. The QR is shown through a signed URL. Sellers are redirected from `/settings`; the database, not the UI, is the authorization boundary.
- **M5 known limitations and risks:**
  - The legacy `promptpay/test-qr.png` is kept on purpose: the cleanup code never deletes it (`shortcut:` comment in `src/features/settings/api/qr.ts`).
  - QR images are re-encoded to at most 640 px and 1 MiB. **No real phone or banking-app scan of a processed image has been done**; the owner should scan it before relying on it.
  - There is no server-side check of the QR's content or image bytes (the Storage API trusts the declared type), so a wrong QR can be saved if the owner approves it. Payment is still confirmed by the seller by hand.
  - Not applied to Cloud, Staging or Production; nothing deployed.
  - Checkout's QR query keeps no cache between visits, so no cross-feature invalidation was added.
  - Not implemented: dynamic-amount PromptPay QR, automatic payment verification, payment gateway.
- **Later:** a few hook and component tests, and one Playwright checkout flow.

Payment data lives on `orders` (`payment_method`, `cash_received_satang`, `change_given_satang`, constrained per method). There is no separate payments table: one payment per order, nothing to join (YAGNI). Add one only if split or partial payments appear.


## 13. M6B-1: independent multi-store foundation, expand step (Completed — Locally Verified 2026-12-24)

**Status: local only. Cloud, Staging and Production: Not Verified, nothing deployed.** Scope is the database *expand* step only. The app still runs on the global role model; nothing in the frontend changed except regenerated types.

- **Roadmap note.** The M6A decision to renumber (multi-store becomes M6; orders list, Realtime, dashboard and later items shift after it) is approved but **not yet applied to the table in section 11**.
- **Migration** `20260101000600_multi_store_expand.sql` (one `DO` block, so all-or-nothing even without a runner transaction):
  - `stores` (`id`, `name` non-blank, `is_active` as the archive flag, `created_at`, nullable `created_by`) and `store_members` (`store_id`, `user_id`, `role` owner|seller, `is_active`, timestamps, `created_by`; PK `(store_id, user_id)`; partial index on `(user_id) where is_active`). RLS is on with **no policy**, and all privileges are revoked from `anon`, `authenticated` and `PUBLIC`.
  - Legacy store **Comic Square**, fixed id `2529147c-41d1-47e6-a5f9-2f9468254d81` (approved in M6A; referenced by the migration, `07_multi_store_expand.test.sql`, the membership script and the rollback script).
  - Nullable `store_id uuid references stores(id) on delete restrict` on `categories`, `products`, `product_variants`, `orders`, `order_items`, `stock_movements`, `settings`. `profiles` is untouched.
  - **Backfill without UPDATE:** each column is added with the store id as a constant default and the default is dropped immediately, so existing rows read the value from the catalog and no row is rewritten. `set_audit` and `touch_settings` never fire and no audit trigger is ever disabled; `created_by`, `updated_by` and `updated_at` are byte-identical (row hashes).
  - Temporary trigger `legacy_fill_store` (BEFORE INSERT on the seven tables, `SECURITY DEFINER`, empty `search_path`, not callable by clients): fills `store_id` only when NULL and exactly one store exists, never overwrites a value, raises `NO_STORE_CONTEXT` with zero or several stores. Clients cannot choose a store (no column grant). **Removed in M6C-1.**
  - In-migration assertions (any failure rolls everything back): row counts, `sum(total_satang)`, `sum(line_total_satang)`, `sum(stock)`, `sum(delta)`, `max(order_no)`, the `orders_order_no_seq` state, row hashes of all eight pre-existing tables excluding `store_id`, settings values, policies and grants hashes, the function fingerprint, the existing trigger set (all enabled), Storage object and bucket fingerprints, and the new-table lockdown.
- **Not in M6B-1 (later phases):** `store_id NOT NULL` (moved to M6C-1, together with dropping the trigger), composite unique keys and FKs, per-store category and SKU uniqueness, the `settings` key redesign, RLS membership policies and helpers, RPC changes, Storage path or policy changes, `create_store`, any frontend store context, `profiles.role` removal.
- **Membership mapping.** `supabase/tests/comic-square-members.mjs` (dry-run by default, `--apply` explicit, local-only guard, mapping file must live outside the repo). Approved mapping: `m5-owner` owner; `m3-seller`, `m3-seller2` and `m3-owner` sellers; `m3-inactive` an **inactive** seller membership (keeps the historical actor visible once profile reads narrow in M6C; no store access). Global `profiles.role` / `is_active` are never changed, so until the M6C cutover the old global authorization is what actually applies. **Execution status: dry-run only; the apply step has not been run and `store_members` is empty.**
- **Rollback** `supabase/rollback/20260101000600_multi_store_expand.down.sql` (not a migration; run by hand). It refuses unless only Comic Square exists, every row still belongs to it, and `store_members` is empty. See `docs/OPERATIONS.md` section 5.
- **Tests:** `07_multi_store_expand.test.sql` (40 assertions). Full pgTAP: 353 assertions in 7 files, with the same 7 known baseline failures as before (`01_pos` 1, 11, 21, 23, 24, 26 and `02_rpcs_security` 83; they assume a clean database) and no new failure. Storage 41/41, image race 8/8, checkout race 6/6, catalog race 7/7. `npm run check`: 30 files, 314 tests.
- **Known limitations:** the zero-store fail-closed branch is not covered by pgTAP (the store cannot be deleted while rows reference it; the one-or-many branch is the same code path); `orders_order_no_seq` advances when test suites run (the migration itself leaves it unchanged); backups live outside Git in a local folder and contain Auth data, so never commit them.


## 14. M6B-2: store-scoped database constraints (Completed — Locally Verified 2026-12-24)

**Status: local only. Cloud, Staging and Production: Not Verified, nothing deployed.** Migration `20260101000601_multi_store_constraints.sql` (one `DO` block, all-or-nothing). `store_id` stays **nullable** (NOT NULL and removing `legacy_fill_store` are M6C-1). No data, policy, grant, RPC, Storage or membership change; `profiles` untouched; `store_members` still empty.

- **Composite targets:** `UNIQUE (store_id, id)` on `categories`, `products`, `product_variants`, `orders`, `order_items`.
- **Composite foreign keys** (MATCH SIMPLE, ON DELETE RESTRICT, validated): `products(store_id, category_id)`, `product_variants(store_id, product_id)`, `order_items(store_id, order_id)`, `order_items(store_id, variant_id)`, `stock_movements(store_id, variant_id)`, `stock_movements(store_id, order_item_id)`. A NULL `category_id` / `order_item_id` is still valid. The existing single-column foreign keys are **kept** (removed in the M6F contract step).
- **Per-store uniqueness:** `categories_name_ci_key` and `product_variants_sku_ci_key` are re-created under the same names as `(store_id, lower(btrim(name)))` / `(store_id, upper(btrim(sku)))`, `NULLS NOT DISTINCT`. The same names keep the app's duplicate-key error mapping (`sku`, `categories_name`) working. The global exact-case `categories_name_key` and `product_variants_sku_key` are dropped (subsumed). `orders.order_no` and `orders.client_request_id` stay **globally** unique and checkout replay semantics are unchanged.
- **Settings:** the singleton `PRIMARY KEY (id)` is dropped (it capped the table at one row) and `UNIQUE (store_id) NULLS NOT DISTINCT` gives one row per store. `id`, its `CHECK (id)` and its default `true` stay because the app still filters `.eq("id", true)`. **Until M6C-1 sets `PRIMARY KEY (store_id)` and drops `id`, `settings` has no primary key.** The Comic Square row and `promptpay/test-qr.png` are unchanged.
- **Preconditions and assertions in the migration:** exactly one store; `store_id` nullable and the legacy trigger enabled on all seven tables; no NULL store; a scan that existing data satisfies every new rule (a violation aborts with table, rule and up to five ids, nothing is repaired); afterwards the full M6B-1-style fingerprint (rows, audit fields, grants, policies, functions, triggers, nullability, Storage) must be unchanged and the added/removed constraints and indexes must be **exactly** the intended sets.
- **Found during verification (frontend impact):** keeping both the single-column and the composite key between the same two tables makes a bare PostgREST embed ambiguous (`PGRST201`; confirmed against the local API). Three selects now name the composite key: `useStock.ts` (`products!product_variants_store_product_fkey`) and `useCatalog.ts` (`categories!products_store_category_fkey`, `product_variants!product_variants_store_product_fkey`). The hint survives the later removal of the single-column keys. Any new embed between these tables needs a hint.
- **Known gap until M6C-1:** MATCH SIMPLE skips the composite check when `store_id` itself is NULL. That cannot happen on insert (the legacy trigger fills it) or through any client grant; NOT NULL in M6C-1 closes it.
- **Environment guard (same task):** `isLocalSupabaseUrl` (`src/shared/lib/envSchema.ts`) decides on the **parsed** hostname (http, `127.0.0.1` or `localhost`, port 54321, no credentials; look-alikes such as `127.0.0.1.evil.com` or `…:54321@evil.com` are rejected). `vite.config.ts` applies it to every command (dev, test, build) unless `VERCEL` is set, so a hosted URL can only be used by a Vercel build; `env.ts` repeats it at runtime in development. The four concurrency / Storage scripts now use a shared parsed check (`supabase/tests/lib/local-guard.mjs`) instead of a spoofable regex. `.env` previously held a hosted-project URL; it now holds the same local values as `.env.local`, and the original was moved outside the repository.
- **Rehearsal:** on a throwaway database restored from a fresh backup, through `psql` in autocommit mode (the CLI `--db-url` path was not used): forced failure left nothing behind, the real migration passed, `07` (40) and `08` (47) passed, the rollback script restored the baseline and refused when a second store existed.
- **Tests:** `08_multi_store_constraints.test.sql` (47 assertions). Full pgTAP: 400 assertions in 8 files, the same **7 known baseline failures** (`01_pos` 1, 11, 21, 23, 24, 26; `02_rpcs_security` 83; they assume a clean database) and no new failure, so the suite is **not** fully green. Storage 41/41, image race 8/8, checkout race 6/6, catalog race 7/7. `npm run check`: 31 files, 330 tests.
- **Sequence:** `orders_order_no_seq` was 588 right after the migration and 700 after the test suites ran (they call `nextval` outside rolled-back transactions); no order changed.

## 15. M6C-1 steps 602 and 603: NOT NULL and Store helpers (Written and rehearsed 2026-12-27; NOT applied to the dev database)

M6C-1 is split into four ordered migrations. All four are now written; 604 and 605 are rehearsed on throwaway databases only and NOT applied anywhere. Applying them needs separate approval.

| # | Migration | Content | Status |
|---|---|---|---|
| 602 | `20260101000602_store_id_not_null.sql` | `store_id` NOT NULL on the seven business tables; `settings` PRIMARY KEY (`store_id`) replaces `settings_store_id_key` | written, rehearsed |
| 603 | `20260101000603_store_helpers.sql` | `is_store_member(uuid)`, `is_store_owner(uuid)`; nothing calls them yet | written, rehearsed |
| 604 | `20260101000604_store_authorization.sql` | Store-scoped policies, RPCs with a leading `p_store_id`, Storage policies, path CHECKs, `store_id` immutability triggers, `my_stores()` / `shares_store_with()`; the actual cutover. The frontend must ship in the same release | written, rehearsed, NOT applied |
| 605 | `20260101000605_drop_legacy_store_fill.sql` | drop `legacy_fill_store` (triggers + function), `settings.id`, `settings_id_check` | written, rehearsed, NOT applied; only after the frontend passes `store_id` everywhere and filters settings by it |

- **Why `legacy_fill_store` must stay until 604/605:** the existing RPCs (`create_product`, `checkout`, ...) and direct inserts do not pass `store_id`; the BEFORE INSERT trigger supplies it, and a BEFORE trigger runs before the NOT NULL check. Rehearsal showed that dropping it first makes `create_product` fail with a NOT NULL violation on `products.store_id`. With two Stores it fails closed (`NO_STORE_CONTEXT`), which is the intended behaviour until the callers pass a Store.
- **Why `settings.id` and `settings_id_check` must stay until 605:** `src/features/settings/api/qr.ts` still updates with `.eq("id", true)`, and the two QR reads use `.maybeSingle()` on an unfiltered table. They move to `store_id` in the frontend step of 604; only then can 605 drop the column.
- **Helpers:** `SECURITY DEFINER`, `STABLE`, `search_path = ''`, caller from `auth.uid()` only. True only for an ACTIVE membership of that Store and an active profile; `is_store_owner` additionally requires role `owner`. NULL Store, unknown Store, unknown user, inactive membership and inactive profile all return false. The Store's own `is_active` (archive) is deliberately not checked yet; decide it together with Store archiving. **Privileges:** this database's default privileges grant EXECUTE on new functions to `anon`, `authenticated` and `service_role` directly, so `REVOKE ... FROM PUBLIC` is not enough; 603 revokes from all four and grants only `authenticated`, and ends with a self-check. Every later migration that creates a function or table must do the same.
- **Restore noise:** restoring a full `pg_dump` of the local Supabase database (`pg_restore`, even `--no-owner`) reports about 33-42 errors in `realtime`, `vault` and extension objects (`permission denied to set parameter "log_min_messages"`, `permission denied for table secrets`, `pg_stat_statements_reset`). None touches `public` or `storage.objects`; the public data, constraints and policies restore identically (hash-compared). Expect `pg_restore` to exit 1.
- **Existing tests adjusted:** `08` now expects `store_id` NOT NULL, `settings_pkey` and a membership table holding only Comic Square rows (the five approved memberships exist locally); `02` test 1 allows the two helpers.

## 16. M6C-1 steps 604 and 605: Store authorization cutover (written and rehearsed 2026-12-27; NOT applied to the dev database)

**Order and coupling.** 604 changes every RPC signature (a leading `p_store_id uuid` is added and the old overloads are dropped), so a frontend built for the old model stops working the moment 604 is applied, and a frontend built for the new model does not work before it. They deploy together. 605 removes the temporary `legacy_fill_store` insert trigger and `settings.id`; it must wait until every insert passes `store_id` and every settings read/update filters on `store_id` (until then `qr.ts` uses `.eq("id", true)` and `.maybeSingle()` on an unfiltered table). 605 refuses to run if a five-argument `checkout` still exists, but it cannot see the client code: that check is a release checklist item.

**Decisions (approved).**
1. Any active Store member (Owner or Seller) may cancel orders, adjust stock and toggle products/variants. Every RPC checks active membership of the Store AND an active profile. Not a member of the named Store: `FORBIDDEN`. Row missing or in another Store: `NOT_FOUND` (same answer, no cross-Store existence leak).
2. `dashboard_summary(p_store_id, p_from, p_to, p_seller_id)`: an Owner sees the whole Store and may filter by a seller who has a membership row in it (otherwise `VALIDATION`); a Seller is forced to their own sales and asking for someone else is `FORBIDDEN`. Enforced inside the RPC.
3. Row-derived RPCs (`cancel_order`, `adjust_stock`, `set_product_active`, `set_variant_active`) also take `p_store_id` and verify the row belongs to it. `checkout`: replaying a `client_request_id` that belongs to another seller or another Store is `VALIDATION`.
4. Clients may supply `store_id` on category, variant and settings inserts (column grant `INSERT (store_id)`); RLS requires active membership (Owner for settings). `store_id` is immutable: no UPDATE column privilege for clients, plus a `store_immutable` BEFORE UPDATE trigger on all seven tables that also stops the table owner (`STORE_IMMUTABLE`).
5. `my_stores()` and `shares_store_with()` exist for the client and for the profile policy: definer, `STABLE`, empty `search_path`, `authenticated` only.
6. Storage: `product-images` stays public-read; new objects must be `<store-id>/products|variants/<id>/<uuid>.webp|jpg`, and the product/variant must already exist in that Store. Legacy unprefixed objects are grandfathered: members of the owning Store can read/delete them through the product/variant row; a legacy object whose row is gone is not deletable through the API by anyone (cleanup is an operator task). `store-assets` is private: members read, Owners insert/delete only `<store-id>/promptpay/<uuid>.webp|jpg`, a referenced object cannot be deleted, there is no UPDATE policy, and the legacy `promptpay/test-qr.png` is readable but can never be written or deleted through the API.
7. `service_role`: replaced RPCs keep the grant they had (postgres, service_role, authenticated); `price_cart` stays internal (postgres, service_role); the new helpers are `authenticated` only. No blanket grants were added to make old and new uniform; `prevent_store_change()` is revoked from everyone (trigger use only).
8. `profiles`: `read_all` becomes `read_co_members` (own row, or a member of one of my Stores). Users of one Store no longer see another Store's people.

**Default privileges.** In this database new functions grant EXECUTE, and new tables grant ALL, directly to `anon`, `authenticated` and `service_role`. Every function created by 604 therefore ends with an explicit REVOKE FROM public, anon, authenticated, service_role followed by the specific GRANT; the POSTCHECK asserts the exact ACL of every function and that `anon`/PUBLIC can execute none of them.

**Safety nets in the migrations.** Each file is one transaction with a PRECHECK (602/603 applied, no unexpected QR value; for 605, 604 applied) and a POSTCHECK (no policy left on the global helpers except the two profile policies, one overload of each RPC with `p_store_id` first, exact ACLs, seven immutability triggers, no Storage UPDATE policy). A failure anywhere leaves nothing behind (rehearsed by forcing a failure after the full body). Rollbacks in `supabase/rollback/` (local only): the 604 down script refuses with more than one Store, after 605, or when a row already points at a Store-prefixed path; rehearsal showed that 605-down then 604-down returns policies, functions, constraints and ACLs to the exact pre-604 fingerprint.

**Tests.** `supabase/tests/database/` 01-08 were rewritten for the membership model (fixtures create their own Store and members, so they no longer depend on local data and the six old `01_pos` / one `02` baseline failures are gone); 09 and 10 are adapted to the post-605 shape; `11_store_authorization` (Owner, Seller, inactive member, inactive profile, account without membership, cross-Store NOT_FOUND, dashboard Owner vs Seller, replay across Stores, direct-insert RLS, immutability, ACLs) and `12_store_storage` (path rules and Storage policies) are new.

**M6C-9 update (migration 609, written, NOT yet run against any database).** (1) *Attempt registration.* 608 let any active member tombstone any uuid, so someone who learned another seller's unsent key could make that sale fail for good. 609 adds `checkout_attempts` (key primary key, Store and seller bound, no client grants) and `begin_checkout_attempt(p_store_id, p_key)`: the client registers the key in its own committed call BEFORE sending checkout. Registration is first come first served and idempotent for the same seller and Store (anyone else: `VALIDATION`; archived Store: `STORE_ARCHIVED`; a discarded key: `ATTEMPT_DISCARDED`; an existing order: `completed`). `checkout` refuses an unregistered key (`ATTEMPT_UNREGISTERED`) and an already discarded one early, but still replays an existing order first, so legacy orders need no registration. `discard_checkout_attempt` works only on the caller's own registered key (`ATTEMPT_UNREGISTERED` otherwise), and a tombstone has a composite foreign key (key, Store, seller) to the registration, so no tombstone can exist for an unregistered key or the wrong seller or Store whatever code inserts it. Limits (owner decision): at most 20 OPEN registrations per seller (counted under a per-seller advisory lock), and an open one older than 7 days is purged lazily by that seller's next registration (a purged key can never complete). Registrations of finished sales and tombstoned keys are never purged. The app closes the registration of a failed sale best-effort (a discard). (2) *Storage.* The four Storage write policies (product-images insert/delete, store-assets insert/delete) now use `is_store_member_writable` / `is_store_owner_writable` (membership plus an active Store); read policies, path rules and the no-UPDATE rule are unchanged. (3) *Isolation.* `require_read_committed()` raises `ISOLATION_UNSUPPORTED` under REPEATABLE READ / SERIALIZABLE in begin, discard, checkout and both triggers, before any write; the correctness argument is that each query in a volatile function takes a fresh snapshot, so after the key lock it sees the winner's commit. PostgREST clients cannot choose a level; the guard covers a role or database default. (4) *Rollbacks* of 608 and 609 lock their tables ACCESS EXCLUSIVE before the safety check and must run in one transaction (`psql -1`). Tests: pgTAP 16, isolation-guard.mjs, rollback-race.mjs, attempt-race.mjs cases 13-14, mocked frontend tests. 609 depends on 608.

**M6C-7 update (migration 608, not applied to dev).** Server-side finalization of an unresolved sale. State machine per idempotency key (the key is the primary identity, scoped to one Store and one seller): *none* (no order, no tombstone; includes every failed or rolled-back checkout, which persists nothing) -> *processing* (an uncommitted `checkout` transaction; not a stored state, it is the per-key advisory lock held until commit or rollback) -> *completed* (an `orders` row, permanent) OR *discarded* (a row in `discarded_attempts`, a permanent tombstone). Exactly one of the two terminal states can ever exist for a key. Serialization: BEFORE INSERT triggers on `orders` and on `discarded_attempts` both take `pg_advisory_xact_lock` on the key first (`attempt_lock`), then check the other table: an order insert for a discarded key raises `ATTEMPT_DISCARDED`; a tombstone insert for a key that has an order raises `ATTEMPT_COMPLETED`. `checkout` itself is unchanged (the trigger fires at its order insert, after the variant locks; discard takes no variant locks, so no lock cycle). `discard_checkout_attempt(p_store_id, p_key)`: active member of that Store and the SAME seller who owns the attempt (an Owner has no power over another seller's attempt; same key from another seller or Store = `VALIDATION`); returns `completed` (+ order id, no tombstone), `discarded` (idempotent) or raises `ATTEMPT_BUSY` (retryable: a checkout for the key is still running, lock timeout 3 s). It never creates an order, touches stock or deletes anything, and works on archived Stores (it writes no business data). Legacy orders are already *completed*: no backfill. Tombstones are immutable (`ATTEMPT_IMMUTABLE`), never purged, and have no client grants. The frontend no longer uses a two-minute age; `checkoutStore.discard` reads back by the original key, then asks the server, and only a server `discarded` clears the attempt (the cart is always kept). Tests: pgTAP 15 (authorization, ownership, archive, ACL, invariants; single session) and `supabase/tests/concurrency/attempt-race.mjs` (separate connections: held checkout vs discard and held discard vs checkout, busy, rollback, randomized simultaneous, lost connections before/after commit, revocation, archive, cross-Store/seller). The frontend tests mock the server. Rollback refuses while any tombstone exists. See OPERATIONS section 3.

**M6C-6 update (migration 607, not applied to dev).** Archive lifecycle (`require_store_active` trigger = the single write rule, `set_store_active` Owner-only, read-only history, cancellation blocked while archived), `my_stores()` with `is_active`, `find_order_by_request_key`, and a guarded discard for unconfirmed sales (frontend: `checkoutStore.discard`, DISCARD machine event). pgTAP 14 covers the database parts; store-race cases 10-11 cover archive vs checkout / stock adjustment; the discard and archived banner are UI-state tests with a mocked server. See OPERATIONS section 3.

**M6C-5 update (migration 606, not applied to dev).** `init_store_settings` (Owner-only, idempotent, race-safe on the `settings` primary key), the legacy QR read pinned to Comic Square, and a frontend hold that keeps the shown Store while a sale is unresolved (`holdDuringSale` in `stores/domain`, used by `StoreGate`). pgTAP 13 covers the database parts; store-race case 9 covers concurrent initialisation; the hold is unit-tested as a pure function (the gate's render-phase state is not exercised: no DOM runtime). See OPERATIONS section 3.

**M6C-3 update.** The concurrency scripts, `seed.sql`, the Storage scripts and the provisioner now follow the 604 contract (see OPERATIONS section 3, 'M6C-3 test infrastructure'). Verified on throwaway databases only: checkout-race 6/6, catalog-race 7/7, new store-race 9/9 (checkout / adjust_stock / cancel across and within Stores), pgTAP 01-12 on an empty database, forced-failure atomicity of the final 604 and 605 files, rollback fingerprint equal to the pre-604 state (except the documented `settings.id` column position), re-apply and 02/11/12. **Not covered:** the Storage HTTP scripts and the provisioner were updated but not run; the ">=1 active Owner" invariant has no database enforcement and no test (M6E).
