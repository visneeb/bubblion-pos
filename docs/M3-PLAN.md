# M3 plan: Products and Inventory (revision 2)

Status: **implemented and verified locally on 2026-12-23 (not on Cloud).** Revision 2 was approved with the clarifications in section 11; section 12 records what was built, what deviates from the plan, and exactly what was and was not tested.
Revision 2 applies the decisions of 2026-12-23: `react-router`, case-insensitive uniqueness, native `<dialog>`/`<select>`, per-variant saves, RPC-enforced last-active-variant invariant.

## 1. Verified database facts (read from the migrations, not assumed)

| Operation | Granted today | Verdict |
|---|---|---|
| Category insert/update | insert/update `(name, is_active)`, RLS `is_active_seller()` | OK as planned |
| Product update | update `(category_id, name, description, is_active)` | OK, but `is_active` and `category_id` need guards (below) |
| Product insert | insert `(category_id, name, description, is_active)` | **Gap**: a product with zero variants can be inserted directly |
| Variant update | update `(name, sku, price_satang, is_active)`; `stock` not writable | OK, but `is_active` must move to an RPC |
| Variant insert | insert `(product_id, name, sku, price_satang, is_active)`; stock starts 0 | OK for "add variant", then `adjust_stock` add |
| `stock_movements` | SELECT only; `read_all` on profiles is any active seller | History + performer name join works |
| `create_product` | atomic, `initial` movement, `DUPLICATE_SKU` on unique violation | Does not check the category is active |
| `adjust_stock` | row lock, `REASON_REQUIRED`, never negative | Reused as is |
| Function allow-list | `02_rpcs_security.test.sql` lists the exact functions `authenticated` may execute | **New RPCs must be added to that list** |

Local pre-flight on current data (read-only, 2026-12-23): 0 normalized SKU duplicates, 0 normalized category duplicates, 0 active products without an active variant, 0 products without variants, 0 products in inactive categories. Local DB has 1 category, 1 product, 2 variants. Nothing exists on Cloud.

## 2. Migration `20260101000200_catalog_integrity.sql` (new file, not an edit of applied ones)

1. `create unique index product_variants_sku_ci_key on product_variants (upper(btrim(sku)))`. Deviation from "upper(sku)": `btrim` added because direct inserts do not trim and `' A'` vs `'A'` would otherwise coexist.
2. `create unique index categories_name_ci_key on categories (lower(btrim(name)))`.
3. Pre-flight queries documented in OPERATIONS.md, to run before any future Cloud push (the index creation fails loudly on duplicates anyway).
4. **Inactive-category guard**: `BEFORE INSERT OR UPDATE OF category_id` trigger on `products`. Raises `CATEGORY_INACTIVE` when the category is inactive and (insert, or `category_id` changed). It `FOR SHARE`-locks the category row so a concurrent deactivation waits. Unchanged `category_id` always passes, so existing products keep their category and stay editable. No trigger on categories: deactivating a category never touches products.
5. **`set_variant_active(p_variant_id uuid, p_active boolean)`**, SECURITY DEFINER, `search_path=''`. Order: `FORBIDDEN` check, lock the **parent product row `FOR UPDATE`**, then the variant. Deactivating the last active variant of an **active** product raises `LAST_ACTIVE_VARIANT`. Locking the product (not only the variant) is what serializes two sellers deactivating two different variants at once.
6. **`set_product_active(p_product_id uuid, p_active boolean)`**, same locking. Activating a product with no active variant raises `NO_ACTIVE_VARIANT`. Deactivating is always allowed.
7. **Grant changes** (otherwise the RPCs are bypassable):
   - `revoke update (is_active) on products` and on `product_variants` from `authenticated`.
   - `revoke insert on products` (create_product is the only way, so "every product has a variant" holds). `product_variants` insert loses `is_active` (new variants are active).
   - Needs verification in pgTAP that revoking the table-level insert also clears the column grants.
8. Invariant stated: *an active product always has at least one active variant*. It holds for every path through PostgREST. It does not cover the SQL editor / `postgres` role (same as every other rule here).

Existing tests that change: the function allow-list in `02_rpcs_security.test.sql` (+2 functions) and its plan count. No other existing assertion touches the revoked grants.

## 3. Product list rules
- Price range and total stock use **active variants only**. A product with no active variants shows "No active variants" instead of a range (possible only when the product is inactive).
- The stock badge is derived from that total. Rows inside a product card (inventory view) list **all** variants, inactive ones tagged "Inactive".
- All of this is a pure `domain/summarizeProduct` function with tests.
- Categories screen lists active and inactive. Selects for new/edited products offer active categories, plus the product's current category if it is inactive (shown as "(inactive)", kept unless changed).

## 4. History
`stock_movements` where `variant_id = ?`, `order by created_at desc, id desc limit 50`, performer via the `profiles(display_name)` embed. The existing `(variant_id, created_at desc)` index serves it. "Showing latest 50" note; no pagination.

## 5. Routing (react-router)
`/` home (existing placeholder), `/stock` (product and inventory list), `/stock/new`, `/stock/:productId`, `/stock/categories`. History and Adjust are dialogs (search param `?history=<variantId>`), so they survive reload. `AuthGate` stays outside the router. `vercel.json` already rewrites everything to `index.html`.

## 6. Stitch references (attached 2026-12-23) and what changes
Screens: Booth Dashboard (tablet, M7), Add/Edit Product (tablet), Product and Inventory List (tablet). Layout, tokens, rail, card/chip/pill styling are kept.

| In the reference | In the app |
|---|---|
| Inline `-` / `+` stock steppers on each variant row | Replaced by an **Adjust** button. A stepper would change stock with no reason and no movement, which breaks the audit rule |
| "Change Photo" | Removed: no schema or storage for product images (out of scope) |
| "Delete Product" | Replaced by the active toggle. No DELETE grant exists |
| Static category list | Active categories from the database |
| "Show in POS Register" toggle | `is_active` through `set_product_active`; blocked with a message if no active variant |
| Stock Qty field on edit | Editable only on create. On edit it is read-only text plus "Adjust" |
| `฿` symbols | `THB` prefix |
| Filter chips All / Low Stock / Sold Out | Kept, plus an "Inactive" chip, a category select and search by name or SKU. Labels follow StockBadge ("Out of stock") |
| Rail: Home / Stock / Sales | Home and Stock only. Sales appears when its milestone ships |
| "Synced" chip, "Product Saved" dialog | Synced chip shows real online/fetching state. Saved feedback is per variant |
| No categories screen, no history, no adjust dialog | No reference. Built from sticker-sheet inputs, segmented control, cards and the modal pattern |

## 7. Edit saves (per variant)
Product fields save with one button. Each variant row has its own Save, pending, success and error state (keyed by variant id; one mutation instance per row). A failed row keeps its edits and shows its own error; other rows are unaffected. "Save all" runs rows with `Promise.allSettled` and reports per-row results. Add variant = insert (stock 0) then optional initial stock through `adjust_stock`; if the second step fails the row shows "created, stock not set. Retry" and the variant stays at 0.

## 8. Testing
**pgTAP (new `03_catalog.test.sql`)**
- Case-insensitive SKU: `cs-pin-01` vs `CS-PIN-01`, padded SKU, rename collision, `create_product` duplicate by case. Same for category names.
- Inactive category: `create_product` and direct category change rejected (`CATEGORY_INACTIVE`); unchanged category on an existing product can still be renamed; deactivating a category leaves products active; inactive categories still readable.
- Last active variant: deactivate last (rejected), deactivate non-last, reactivate, product activation with none (rejected), inactive product with all variants inactive allowed, unknown id `NOT_FOUND`, inactive seller `FORBIDDEN`, anon denied.
- Direct permissions: seller can update name/sku/price/description/category; cannot update `stock`, `is_active`, audit columns; cannot insert a product; inactive seller's updates change 0 rows and inserts fail.
- Structural: allow-list updated.

**Concurrency (new `catalog-race.mjs`, real parallel connections, local only, same guard as checkout-race)**
- Two sessions deactivate two different variants of a 2-variant product, repeated N rounds: exactly one succeeds, one gets `LAST_ACTIVE_VARIANT`, at least one variant stays active.
- `set_product_active(true)` against `set_variant_active(false)` on the same product.
- Two sessions create `ABC-1` and `abc-1` at once: exactly one wins.
- `adjust_stock` remove racing remove: stock never negative.

**Vitest (node)**: product price/stock summary, SKU/price/form schemas, error-code mapping (incl. new codes and constraint names), stock-after preview, filters, and a per-variant batch-save helper with a fake saver where one row fails (others persist, failed row keeps edits). Components via `renderToStaticMarkup`.

**Local browser pass** (headless Chrome, as in M2): create simple and multi-variant, edit, adjust, history (50 cap), partial-failure save with a deliberately duplicate SKU, inactive seller blocked.

Not claimed: DOM interaction tests (the Vitest setup is node-only) and anything on Cloud.

## 9. Sequence
1. Migration + pgTAP + concurrency script + types regeneration (database first, so the UI builds on proven rules).
2. Router, shell (rail / bottom tabs) and shared primitives (`Dialog`, `Select`, `Field`, `SegmentedControl`, `EmptyState`, `Skeleton`).
3. Categories.
4. Stock list: read, summaries, filters.
5. Create product.
6. Edit product and variants, active toggles.
7. Adjust and history.
8. Final M3 review, docs, roadmap.
`npm run check` after each step; docs updated at each.

## 10. Open items for you
- Confirm the `btrim` in the SKU index and the `revoke insert on products` (both go slightly beyond what you listed).
- `dashboard_summary.low_stock` uses `stock <= 5` but the UI uses `LOW_STOCK_MAX = 3`. Left alone for M3 (dashboard is M7). Pick one number before M7.
- No `SKU` canonical-form CHECK (e.g. `sku = upper(btrim(sku))`). The index gives uniqueness; the UI uppercases. Add the CHECK if you want the database to guarantee uppercase storage.

## 11. Clarifications approved with revision 2

Decisions: `upper(btrim(sku))` and `lower(btrim(name))` indexes, both RPCs, the inactive-category trigger, revoking product INSERT and direct `is_active` updates, latest-50 history, React Router, native dialog/select, per-variant saves: all approved. **No CHECK forcing uppercase SKU** (UI normalizes only).

1. **Product INSERT privilege, both paths.** The migration revokes the table-level INSERT *and* each column-level INSERT on `products` explicitly, and drops the `ins` policy. Same for `is_active` INSERT and UPDATE on `product_variants` (new variants take the column default). pgTAP asserts `has_table_privilege`, `has_column_privilege` per column and a real INSERT attempt (42501). Local experiment before writing it (rolled back): on this Postgres a table-level `REVOKE INSERT` did also clear the column-level grants, so the explicit column revokes are defence in depth, not a workaround.
2. **`create_product` invariants.** Inspected: an empty `p_variants` is already rejected (`VALIDATION`). Variants could not be created inactive, so "all variants inactive" was unreachable. The migration re-creates the function with an optional per-variant `is_active` boolean, rejects a non-boolean value, and rejects the call when no variant is active (`VALIDATION`, nothing written). Covered by pgTAP.
3. **Dialog URL state.** `?history=<variantId>` and `?adjust=<variantId>`. Dialog open state is *derived from the URL*, so reload restores it and browser back/forward opens and closes it. Opening pushes a history entry; closing goes back when the entry was pushed by the app, else removes the param with replace. Only one dialog at a time.
4. **Low-stock threshold = 3 everywhere.** M3 keeps the UI behavior. `dashboard_summary` (currently `stock <= 5`) must change to 3 **before M7**. Tracked in the roadmap row for M7.
5. **Docs.** `STAGING-DEPLOYMENT.md` A4 now expects three migrations in the dry-run. Migrations 1 and 2 are not modified.

## 12. Result (local only)

**Built:** migration `20260101000200_catalog_integrity.sql`; react-router shell (rail on md+, bottom tabs below); shared `Dialog` (native), `Select` (native), `Field`, `SegmentedControl`, `Switch`, `EmptyState`, `Skeleton`, `Notice`, `LinkButton`; `features/categories`, `features/products`, `features/inventory`. Routes: `/`, `/stock`, `/stock/new`, `/stock/:productId`, `/stock/categories`.

**Deviations from the plan**
- **No "Save all" button.** Each variant has its own Save, pending, success and error state; that is what was approved, and Save all would only add coordination code. Add it if sellers ask.
- **Category chip filter counts and low/out filters use the product total of active variants** (a sold-out variant of a stocked product does not make the product "out"). The per-variant badges in each card still show every variant.
- The create form always creates active variants; the `is_active` option exists in `create_product` (so the all-inactive rule is enforceable and tested) but the UI does not use it.
- `Home` and `Stock` are the only nav items. Switch seller stays on Home.

**Defect found by the existing tests during step 1:** the new RPCs were executable by `anon` via PUBLIC. Fixed (see SECURITY-REVIEW M3 section).

**Evidence (all executed, local stack, 2026-12-23)**

| Check | Result |
|---|---|
| `supabase test db` after `db reset` | 196/196 (01: 27, 02: 97, 03: 72) |
| `npm run db:test:concurrency` | checkout 6/6, catalog 7/7 |
| Negative control (product lock removed from `set_variant_active`) | race tests failed as expected (both sessions succeeded); function restored by `db reset` |
| `npm run check` (lint, typecheck, Vitest, build) | exit 0, 11 test files / 77 tests, run twice after the last change |
| Headless Chrome against the local stack (`m3e2e.mjs`, scratch script, not in the repo) | 36/36 |

Browser checks covered: list totals and badges, THB display, category create / duplicate-by-case / deactivate, inactive category not offered, create validation, simple and multi-variant create, in-form and database duplicate SKU, per-variant partial failure with reload, last-active-variant message, totals excluding an inactive variant, product show/hide switch, Adjust (negative blocked, success, URL cleanup), History (entry contents, reload, back, forward, Escape, 50-row cap with note), direct `?adjust=` link, offline disables writes, no horizontal overflow at 390px, inactive seller blocked.

**Not tested / limits**
- No DOM component tests (Vitest is node-only); components are covered by the browser run, not by unit tests. The browser script is not committed.
- Partial-failure saving is proven in the browser against the real database, not in Vitest.
- Not run: light-mode visual review of the new screens (screenshots were dark), screen-reader and keyboard-only passes, a two-device realtime check (M7), real phones, anything on Cloud/Staging.
- **Intermittent "no tests / reading 'config'" from Vitest: cause found.** It happens only when the shell's working directory has a lower-case drive letter (`d:\\...`, as VS Code terminals and this tool harness often start). Vitest then sees the root as `d:/...` and loads itself twice. Any explicit `cd` to the project (even typing `d:/...`) normalises it and the suite passes; it is an environment quirk, not a code or test defect. An attempt to pin `root` in `vite.config.ts` did not fix it and was reverted. See OPERATIONS.md, Troubleshooting.
- History is capped at 50 rows, no pagination. Edits are last-write-wins.

**Before M7:** change `dashboard_summary` low-stock threshold from 5 to 3.

## 13. Select and Dropdown restyle (after the Stitch select reference)

Supersedes decision 3 for `<select>`: the native popup is replaced by a custom listbox `Select` (`src/shared/ui/Select.tsx`, API `value`, `onChange(value)`, `options[{value,label,tag?,disabled?}]`, `variant` `pill` for filters or `field` for forms, `placeholder`). `Dropdown` (action menu) shares the same frosted panel and item styles (`menuStyles.ts`). The three former native selects (stock category filter, product category, adjust reason) use it. Native `<dialog>` is unchanged.

Behaviour: keyboard (Arrow keys, Enter/Space, Escape), selected option `aria-selected` with a check mark, disabled options and an "Inactive" tag are supported, outside click closes, Escape inside a dialog closes only the menu, and the menu opens upward when there is no room below. Verified in headless Chrome (14/14 for Select, 9/9 earlier for Dropdown) and in light and dark schemes. The Dropdown menu was not re-run in the browser after it adopted the shared styles.

## 14. Mobile layout pass and Account menu

After review feedback ("mobile responsive is not good layout"): product cards, variant rows, edit and create forms, categories header, filter chips and the bottom nav were reworked for phones (details in `DESIGN.md`). The seller card and Switch seller moved from Home into an Account menu in the nav (`src/app/AccountMenu.tsx`); Home is now a short greeting placeholder until M4.

Verified (local, headless Chrome): no horizontal overflow at 360, 390 and 820px; stock list, edit page and Account menu screenshots reviewed at 390 and 820px; menu opens inside the viewport, Escape closes it, Switch seller signs out; `npm run check` green before the menu was added and the build green after. Not verified: categories, new-product and adjust screens at phone widths (screenshots not viewed), light mode, real devices, screen readers, the Dropdown after its restyle. The scratch script `m3e2e.mjs` is stale (old selectors) and was not re-run.

## 15. Navbar restyle (Stitch "Responsive NavBar" reference)

The nav was extracted to `NavBar.tsx` and restyled to the reference (see `DESIGN.md`): 80px rail with Account anchored at the bottom, three-column 52px bottom bar on phones. Page padding beside the rail changed from `pl-28` to `pl-24`. Verified in headless Chrome at 390px and 820px (screenshots viewed; menu opens in view, Escape closes, Switch seller signs out) and `npm run check` green (13 files, 83 tests, build). Not verified: light mode, real devices, screen readers, other screens' layout after the 4px rail change.

Follow-up: a CSS-filled Lucide icon looked wrong, so the nav icons moved to Phosphor (`fill` when active, `regular` otherwise) and the phone active tab background became solid `primary-container`. Re-checked in headless Chrome at 390px and 820px; `npm run check` green. Light mode not checked.

## 16. Icons and motion (Phosphor, GSAP)

Two dependencies were added after review feedback: `@phosphor-icons/react` (nav icons only, `fill` when active; Lucide has no filled variants and stays the icon set everywhere else) and `gsap` + `@gsap/react` for enter animations (menus, dialog, route fade, product cards) and the nav icon crossfade. Details and the CSS-vs-GSAP split are in `DESIGN.md` ("Motion (GSAP)"). Verified in headless Chrome at 820px: nav icons caught mid-crossfade and ended filled, dialog/menu/cards finish and leave no inline styles, no console errors; `npm run check` green (13 files, 83 tests, build). Not verified: perceived timing in a real browser (one headless run finished the dialog fade late), reduced-motion behaviour, light mode, bundle size impact (the JS chunk was already over 500 kB).
