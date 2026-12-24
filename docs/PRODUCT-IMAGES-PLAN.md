# M3b: product and variant images (plan, revision 2, 2026-12-23)

Status: **built and verified locally on 2026-12-23** (results and deviations in section 16). Revision 2 recorded your review of revision 1 (six decisions, three extra requirements). Nothing was applied to Supabase Cloud or Production, and nothing is committed.

The roadmap lives in `ARCHITECTURE.md` section 11 (there is no separate roadmap file). M3b sits between M3 and M4.

## 1. Approved decisions

| # | Decision | Detail |
|---|---|---|
| 1 | Separate public bucket | `product-images`: public read; only **active authenticated sellers** upload and delete; **no UPDATE policy** (objects are immutable); `store-assets` (private, owner-only QR) is unchanged; nothing sensitive is ever stored in `product-images`. |
| 2 | Image processing | One image per product, one optional image per variant. One rendition per image, longest side **640 px**, WebP preferred with JPEG fallback. No thumbnails, no galleries. |
| 3 | Upload feedback | Step status: **Preparing, Uploading, Saving**. No percentage bar. |
| 4 | Milestone | **M3b: Product and Variant Images**, completed before M4 (POS Register and Checkout). Other milestone scopes unchanged. |
| 5 | Validation | Client-side validation plus Storage limits (1 MiB, MIME list) are sufficient for the MVP. Server-side dimension validation (Edge Function) is **deferred**; accepted limitation (section 11). |
| 6 | Orphan cleanup | Manual report and manual cleanup. **No automatic background job.** |

### Additional approved requirements

- **A. Fallback rule.** Display priority is always variant image, then product image, then placeholder. Variants without their own image all share the product image. One reusable, tested domain function; no fallback logic in UI components.
- **B. Removing a product image never touches variants.** It only clears `products.image_path`. Variants with their own image keep showing it; variants without one show the placeholder afterwards. Explicit unit, database and browser tests.
- **C. Select is not upload.** Picking a file creates only a local preview. Nothing is uploaded until the user explicitly saves. Cancelling or leaving before save creates no Storage object. A late upload response can never attach an image after cancellation. If an upload started and is cancelled or fails, the new unreferenced object is deleted best effort. Referenced objects are never deleted.

### The six review questions, resolved

| Question | Resolution |
|---|---|
| Public bucket `product-images`, seller-only write, immutable paths, no UPDATE? | Approved |
| One 640 px WebP rendition, JPEG fallback, no thumbnails? | Approved |
| Step status instead of a progress bar? | Approved |
| Schedule before M4 or after M5? | **M3b, before M4** |
| Client validation plus bucket limits enough? | Approved; dimension check on the server deferred |
| Manual orphan cleanup acceptable? | Approved; no automatic job |

## 2. What exists today (inspected)

| Area | Finding | Effect |
|---|---|---|
| Storage | One private bucket `store-assets` (2 MiB, png/jpeg/webp, read active sellers, write owner only). Limits are enforced by the Storage API, not SQL (R4). | New bucket, new policies. `store-assets` untouched. |
| Tables | `products`, `product_variants` have no image column. `on delete restrict`, no DELETE grants. | Rows are never deleted, so no cascade cleanup. |
| Grants | Products UPDATE `(category_id, name, description)`; variants INSERT `(product_id, name, sku, price_satang)`, UPDATE `(name, sku, price_satang)`. | One new UPDATE column grant per table, nothing loosened. |
| RPC | `create_product` returns only `{product_id}` and is the only product insert path. | Stays unchanged. Images attach after creation. Variant ids are looked up by SKU (unique) with one read after create. |
| Frontend | `useCatalog` embeds variants. `ProductCard`, `VariantEditor`, `CreateProduct`, `EditProduct`, `ProductFields` exist with per-row saves and partial-failure reporting. | Reuse those patterns. |
| Orders | `order_items` snapshot name, SKU, price. | Images are not snapshotted. Checkout, stock, price, SKU rules unchanged. |
| Offline | Writes disabled offline, `networkMode: 'always'`, no queue. | Image changes are online-only. |
| M3 scope | `M3-PLAN.md` removed "Change Photo" as out of scope. | This plan deliberately reverses that. Recorded in `M3-PLAN.md` only by reference here, the M3 document is not edited. |

## 3. Architecture

```
Browser                                    Supabase
-------                                    --------
ImageField: choose file
  -> validate + downscale (local only)     nothing uploaded yet
  -> local preview (object URL)
user presses Save
  -> upload (new unique path) ───────────> Storage API, bucket product-images
  -> compare-and-set image_path ─────────> PostgREST UPDATE on products / product_variants
  -> delete old object (best effort) ────> Storage API (policy: only if unreferenced)
useCatalog embeds image_path  <──────────  same rows as today
productImageUrl(path) -> URL string        (pure, no network)
```

No Edge Function, no new backend. Everything is browser + RLS + Storage policies.

### Image rules

- Longest side 640 px, WebP quality about 0.8 (typically 30 to 90 KB), JPEG only when the browser cannot encode WebP (the output type is checked, because `toBlob("image/webp")` can silently return PNG).
- Objects are **immutable**: every upload uses a new random UUID name, never overwritten, so URLs can be cached for a year and "replace" is a safe sequence.
- Paths: `products/<product_id>/<image_uuid>.(webp|jpg)` and `variants/<variant_id>/<image_uuid>.(webp|jpg)`.
- Canvas re-encode strips EXIF (including GPS).

### URL resolution

`image_path` stores only the relative path, never a full URL, so the Supabase host can change. `productImageUrl(path)` in `shared/lib` builds `${VITE_SUPABASE_URL}/storage/v1/object/public/product-images/${path}` as a pure string (no Supabase import, so the lint boundary is respected). A missing or broken file falls back to the placeholder through the image `onError`.

### Fallback rule (requirement A)

```
effectiveImagePath(variant, product) = variant.image_path ?? product.image_path ?? null
```

`null` means "render the placeholder". It lives in `features/products/domain/image.ts` and is the only place the priority is decided. Product cards, variant rows and the M4 POS all call it. The product-level thumbnail on a card uses the product's own `image_path` (its own effective image).

## 4. Database and Storage design (sketch, not applied)

New migration `20260101000300_product_images.sql` (new file, earlier migrations untouched):

1. `image_path text` (nullable, no backfill) on `products` and `product_variants`.
2. `CHECK` that the path belongs to its own row: `image_path is null or image_path ~ ('^products/' || id || '/[0-9a-f-]{36}\.(webp|jpg)$')`, and `variants/` for variants.
3. `grant update (image_path)` on both tables. No INSERT grant for the column. `set_audit()` already stamps `updated_by`.
4. Bucket `product-images`: public, `file_size_limit` 1 MiB, `allowed_mime_types {image/webp, image/jpeg}`.
5. `storage.objects` policies for this bucket only:
   - INSERT: `is_active_seller()`, name matches the path regex, and the id in the path is an existing product (or variant for `variants/`).
   - DELETE: `is_active_seller()`, same path shape, **and no product or variant row references the path**.
   - SELECT: active sellers only (listing, orphan report). Anonymous users can fetch a known public URL but cannot list.
   - **No UPDATE policy.**
6. Regenerate `database.types.ts`.

Unchanged: `create_product`, `set_*_active`, `adjust_stock`, checkout, cancel, all existing grants and RLS, all `store-assets` policies.

**Requirement B at the database level:** the only statement a product-image change issues is an UPDATE of one column on one `products` row. There is no trigger, cascade or function that touches `product_variants`, and none will be added. pgTAP proves variant `image_path` values are identical before and after.

## 5. Workflows

All state transitions are explicit. "Save" is a user action.

**Choose a file (product or variant)**
Local only: validate (magic bytes, size, dimensions), decode with `createImageBitmap` and downscale, create a preview from an object URL (status: Preparing). Nothing is sent. Choosing a different file replaces the pending one (previous object URL revoked). Errors (wrong type, too large, corrupt) show inline and keep any existing saved image.

**Cancel / leave before Save**
The pending file and preview are discarded and the object URL is revoked. Zero Storage requests. Leaving the page (navigation, tab close) before Save has the same effect because nothing was sent.

**Save a new image**
1. Upload to a new unique path (Uploading). Failure: nothing changed, error with Retry, the pending file is kept.
2. `UPDATE ... SET image_path = <new> WHERE id = <row> AND image_path IS NULL` with the row-count check (Saving). Failure: delete the new object (best effort), error with Retry.

**Replace**
Same, but step 2 is `WHERE image_path = <old>` (compare and set), then step 3 deletes the old object best effort. If another seller changed it meanwhile, zero rows update: the new object is deleted and the user sees "This image was changed by someone else. Reload and try again."

**Remove**
`UPDATE ... SET image_path = NULL WHERE image_path = <old>` on that one row, then delete the old object best effort. The row changes first, so a failed delete only leaves an orphan, never a broken reference. Removing a **product** image never touches variants (B).

**Cancel during Upload**
Cancel is available during Preparing and Uploading, disabled once Saving begins (the commit point). The orchestration takes a cancellation token. When the upload promise settles and the token is cancelled, the orchestrator deletes the just-uploaded object (best effort) and **does not run the DB update**. Because the orchestrator is a plain async function, not tied to component lifetime, this also works when the user navigates away mid-upload. A late response therefore cannot attach an image after cancellation.

**Create product with photos**
Photos chosen on the create form stay local. On submit: `create_product` (unchanged) runs first, then one read maps the new variants' ids by SKU, then each pending photo goes through the same Save sequence. A failed photo does not undo the product ("Product saved, photo failed, retry from Edit"), the same partial-failure pattern as M3. Cancelling the form before submit uploads nothing.

**Deactivation**
Keeps images. Rows are never deleted and nothing else references the files.

**Orphans** (upload without a DB update, or a failed old-file delete, or a tab closed mid-upload): left in place, small, harmless. Found and removed manually (`OPERATIONS.md`). Marked as a `shortcut:` limit.

User-initiated retry only. No automatic retry, no offline queue.

## 6. Frontend design

- `features/products/domain/image.ts` (pure): `sniffImageType`, `checkSourceImage`, `imagePath`, `effectiveImagePath`, and the output-type decision.
- `shared/lib/productImage.ts`: `productImageUrl`.
- Browser-only helper (decode, downscale, encode) in `features/products/`, kept apart from the pure domain code.
- `features/products/api/useImages.ts`: `useSetImage(kind)` for `"product" | "variant"` (identical sequence, DRY) and a pure orchestrator `saveImage({ upload, update, remove, isCancelled, ... })` whose I/O functions are injected so every failure path is unit-testable.
- `features/products/ImageField.tsx`: states `empty | pending(preview) | saved | busy(step) | error`. Buttons Choose/Replace, Save photo, Cancel, Remove (44 to 48 px). Disabled while offline.
- `features/products/ProductImage.tsx`: one presentational component (square, `object-cover`, fixed box, lazy, async decode, `onError` to placeholder). Used by cards, variant rows and later the POS.
- `useCatalog` select adds `image_path`; invalidation uses the existing `['catalog']` root.
- UI never computes a fallback itself; it passes `effectiveImagePath(...)` to `ProductImage`.

## 7. Validation

| Check | Where | Rule |
|---|---|---|
| Real format | Client | Magic bytes for JPEG, PNG, WebP. Extension and `file.type` are not trusted. HEIC, GIF, SVG rejected with a clear message. |
| Source size | Client | Over 10 MB rejected before decoding. |
| Source dimensions | Client | Over 12 megapixels or 8000 px on a side rejected; decode with resize options. |
| Corrupt file | Client | Decode failure: "This file is not a valid image". |
| Output size | Client + bucket | Under 1 MiB, else re-encode once at lower quality, else error. Bucket limit 1 MiB is the server backstop. |
| Output type | Bucket | `image/webp` and `image/jpeg` only. |
| Path | Storage policy + CHECK | Own folder, existing product or variant, correct extension. |
| Dimensions on server | **Deferred** | Needs an Edge Function. Accepted limitation. |
| Duplicates | Client | Re-saving the same pending file after success is a no-op; no content hashing. |

## 8. Security considerations

- No service-role key anywhere. Everything runs as the signed-in seller on the publishable key.
- Permission comes from `is_active_seller()` on the JWT. No client-submitted actor.
- Least privilege: UPDATE on exactly one new column per table; INSERT and DELETE on one bucket under path rules; no UPDATE on objects.
- Sellers cannot write outside `products/<existing id>/` or `variants/<existing id>/`, or into any other bucket.
- The database blocks deleting any referenced object. The orchestrator additionally only deletes paths it created itself or the old path it has just unlinked.
- Public read means a known URL is viewable by anyone. Names are random UUIDs and anonymous listing is blocked. Photos are merchandise, not sensitive data.
- Public bucket and private bucket stay documented separately: `store-assets` rules (private, anonymous 400/404) are unchanged.
- Bucket size and MIME limits are enforced by the Storage API, not by SQL (same as R4), so they are tested through the API.
- Client validation is for usability, not trust; the backstops are the bucket limits, the path policy and the CHECK.
- Existing authentication, authorization, audit, stock and checkout behaviour and all M2 and M3 guarantees are preserved.

## 9. Edge cases

| Case | Behaviour |
|---|---|
| Product image only | Product and all its variants show it. |
| Variant image only | That variant shows it; the product card shows the placeholder; other variants show the placeholder. |
| Several variants without images | All share the product image. |
| Product image removed | Variants with own images unchanged; others show the placeholder. |
| Replace | Upload new, compare-and-set, delete old best effort. |
| Upload ok, DB update fails | New object deleted best effort; row unchanged. |
| DB ok, old delete fails | Success reported; orphan left for the manual report. |
| Cancel before Save | No Storage object exists. |
| Cancel during upload / late response | Object deleted, no DB write. |
| Network lost during upload | Step fails, row unchanged, Retry. Offline disables the controls. |
| Two sellers replace at once | One wins; the other gets the conflict error and its new object is deleted. |
| Referenced image | Never deleted (database policy). |
| Broken or missing file | Placeholder through `onError`. |
| Product or variant deactivated | Images kept. |
| Tab closed mid-upload | Possible orphan, found by the manual report. |

## 10. Testing requirements

Nothing here has been run. Claims of "passed" are only allowed after actual execution and are recorded in `M3-PLAN`-style result sections when the work is done.

**Vitest (domain and UI, node, `renderToStaticMarkup`)**
- Variant image beats product image. Product fallback works. Placeholder (`null`) when neither exists.
- Several variants without images all resolve to the product image.
- **Removing the product image leaves variant images unchanged** (data-level test on the resolver and on the orchestrator's remove call, which must issue exactly one update on the product row).
- **Selecting a file performs zero uploads** (injected `upload` spy not called by the select step).
- **Cancel before Save: zero Storage uploads** (spy).
- **Cancel during upload: the late upload result does not run the DB update** and the uploaded object is deleted (fake that resolves after cancel).
- Magic bytes (JPEG/PNG/WebP accepted; GIF, HEIC, SVG, empty, truncated, spoofed extension rejected); size and dimension boundaries; output type fallback with a stubbed `toBlob`.
- Orchestrator: upload fails (no DB write); DB update fails (new object deleted); compare-and-set mismatch; old delete fails (success plus warning); remove with delete failure; cleanup failure never hides a successful save; it never deletes a path it did not create or just unlink.
- `ImageField` states render (empty, pending, saved, busy per step, error, offline-disabled); `ProductImage` with `null` renders the placeholder in the same box as a photo; `onError` fallback.

**pgTAP (`04_product_images.test.sql`)**
- Columns exist and are nullable; CHECK rejects another row's path, wrong prefix, wrong extension, non-UUID.
- Seller can UPDATE `image_path`; still cannot write `is_active`, `stock`, `sku` etc.; anon cannot.
- **Clearing `products.image_path` leaves every `product_variants.image_path` unchanged.**
- Bucket: public, 1 MiB, the two MIME types. `store-assets` still private with unchanged policies (assert the policy list).
- Policies: active seller can insert a correct path; cannot insert for a missing product, wrong folder, wrong extension, another bucket; inactive seller denied; **anon cannot insert, delete or list**; no UPDATE policy exists and an update attempt changes nothing; DELETE allowed for an unreferenced object, denied when referenced by a product, denied when referenced by a variant.
- Existing function and grant structural tests still pass.

**Storage API script (Node, local)**
Seller uploads a valid image; 2 MiB file and `image/gif` rejected; wrong path rejected; unauthenticated upload and delete rejected; **public GET works without a session**; **anonymous list returns nothing**; seller upsert/overwrite of an existing object rejected.

**Concurrency script (Node, local)**
Two sellers replace the same product image simultaneously: exactly one wins, the other gets the conflict error, its new object is removed, no referenced object is deleted. Cancel and upload-completion race: repeated runs end with zero referenced new objects.

**Browser (headless Chrome, local)**
Select shows a preview with **zero** Storage requests (request log); Cancel and navigate-away produce zero requests; Save uploads and shows the image; replace; remove; **removing the product image keeps a variant's own image**; a text file renamed `.jpg` is rejected; offline disables the controls; broken-image URL shows the placeholder; mid-upload network failure then Retry; no horizontal overflow at 360, 390 and 820 px; light and dark; cards equal size with and without images.

**Not testable here:** real phone cameras, iOS HEIC behaviour, real Safari WebP encoding (covered only by the stubbed-encoder unit test).

## 11. Implementation checklist

Each step is a unit of work with its own check. Existing conventions apply (feature folders, Zod at boundaries, oxlint boundaries, no `any`). No new dependency is expected.

**Step 1. Migration and `image_path` columns**
- Files: create `supabase/migrations/20260101000300_product_images.sql`; regenerate `src/shared/lib/database.types.ts`.
- Depends on: approval, local Supabase running.
- Behaviour: columns added, nothing else changes. Earlier migrations untouched.
- Tests: `db reset` succeeds; existing pgTAP (196) still passes.
- Done when: reset and existing pgTAP green, types regenerated.

**Step 2. Constraints and column grants**
- Files: same migration.
- Depends on: step 1.
- Behaviour: path CHECKs; `grant update (image_path)` on both tables; no other grant change.
- Tests: `04_product_images.test.sql` sections for columns, CHECK, grants, variant-unchanged (B).
- Done when: those assertions pass and the existing grant tests are unchanged.

**Step 3. Bucket and Storage policies**
- Files: same migration; `supabase/tests/database/04_product_images.test.sql`; new `supabase/tests/storage/product-images.mjs`; `package.json` script `db:test:storage`.
- Depends on: step 2.
- Behaviour: public bucket, 1 MiB, webp/jpeg; INSERT and DELETE per path rules; SELECT for sellers; no UPDATE; `store-assets` untouched.
- Tests: pgTAP policy cases (including anon cannot list/insert/delete, referenced delete denied, store-assets unchanged); Storage API script (limits, public GET, anonymous list).
- Done when: pgTAP and the Storage API script pass.

**Step 4. Image validation and browser processing**
- Files: create `features/products/domain/image.ts` (+ test), `shared/lib/productImage.ts` (+ test), browser helper (decode, downscale, encode) with a stubbable encoder.
- Depends on: none (parallel with 1 to 3).
- Behaviour: section 7 rules; clear typed error codes mapped to messages.
- Tests: magic bytes, boundaries, output-type fallback, path format equals the DB regex, URL builder.
- Done when: Vitest green and `npm run check` green.

**Step 5. Upload orchestration**
- Files: create `features/products/api/useImages.ts` (hook + pure `saveImage`/`removeImage` orchestrator) (+ test); extend `shared/lib/catalogError.ts` for `IMAGE_CHANGED`, `UPLOAD_FAILED`.
- Depends on: step 4 (types and path helper).
- Behaviour: section 5 sequences, compare-and-set, cancellation token with the commit point at Saving, best-effort cleanup that only deletes own or just-unlinked paths, invalidates `['catalog']`.
- Tests: every orchestrator case in section 10 (including select = zero uploads, cancel = zero uploads, late response, remove touches one row).
- Done when: orchestrator tests green.

**Step 6. Product image UI**
- Files: create `ImageField.tsx`, `ProductImage.tsx` (+ render tests); edit `ProductFields.tsx`, `EditProduct.tsx`, `CreateProduct.tsx`/`ProductFormPage.tsx` (pending photo kept local, attached after `create_product`).
- Depends on: steps 4 and 5.
- Behaviour: choose, preview, Save photo, Cancel, Replace, Remove, step status, errors with Retry, offline disabled, 44 to 48 px targets.
- Tests: render states; browser run for select/cancel/save/replace/remove and zero requests before Save.
- Done when: product photo flows work in the browser at 390 and 820 px.

**Step 7. Variant image UI**
- Files: edit `VariantEditor.tsx`, `AddVariant.tsx` (optional photo, saved after the variant exists), `CreateProduct.tsx` (SKU-to-id lookup after create).
- Depends on: step 6.
- Behaviour: small thumbnail with Choose/Save/Replace/Remove per variant, independent of the product image; image is never required.
- Tests: browser run for replace/remove of a variant image independent of the product image.
- Done when: variant flows work and per-variant failures do not block other variants.

**Step 8. Fallback rendering**
- Files: edit `domain/image.ts` (already holds the resolver), `ProductCard.tsx`, variant rows.
- Depends on: steps 6 and 7.
- Behaviour: every image goes through `effectiveImagePath`; no other fallback code exists (grep-verified).
- Tests: resolver cases, including shared product fallback and product removal not affecting variants.
- Done when: unit tests and a browser check of both removal cases pass.

**Step 9. Product list and POS rendering**
- Files: edit `useCatalog.ts` select (add `image_path`), `ProductCard.tsx`. M4 will reuse `ProductImage` and `effectiveImagePath`; no POS screen is built in M3b.
- Depends on: step 8.
- Behaviour: cards equal size with and without images; lazy, fixed-size boxes.
- Tests: render test for equal box classes; browser overflow check at 360, 390, 820.
- Done when: stock list renders correctly with a mix of images and placeholders.

**Step 10. Cancellation and cleanup behaviour**
- Files: orchestrator and `ImageField` (cancel wiring, unmount cleanup of object URLs).
- Depends on: steps 5 and 6.
- Behaviour: cancel enabled in Preparing and Uploading, disabled in Saving; unmount mid-upload still cleans up; object URLs revoked.
- Tests: cancel-before-save and cancel-during-upload unit tests; browser request-log assertion of zero Storage calls.
- Done when: those tests pass.

**Step 11. Error handling and concurrent edits**
- Files: `useImages.ts`, `catalogError.ts`, UI error text.
- Depends on: steps 5 and 6.
- Behaviour: typed errors, Retry, conflict message, concurrent replace resolved by compare-and-set.
- Tests: orchestrator failure cases; concurrency script.
- Done when: unit tests and the concurrency script pass.

**Step 12. Tests and local verification**
- Files: scripts above plus a browser script (scratch, like earlier ones) and results recorded in this document.
- Depends on: all steps.
- Behaviour: run everything in section 10 that is applicable locally.
- Tests: `db reset`, `supabase test db`, `db:test:storage`, `db:test:concurrency`, `npm run check` (from `D:/...`), browser run.
- Done when: results are recorded exactly (passed, failed, not tested) and docs (ARCHITECTURE, SECURITY-REVIEW, STAGING-DEPLOYMENT, OPERATIONS, DESIGN) are updated to say "built".

## 12. Approved scope, deferred features, accepted limitations

**Approved scope (M3b):** everything above.

**Deferred (not in M3b):**
- Server-side image dimension validation (Edge Function).
- Automatic orphan cleanup job.
- Thumbnails or multiple renditions; galleries or multiple images.
- Percentage progress bar or resumable uploads.
- Offline image caching (candidate for M8 PWA work).
- CSV/Excel image import (design below, nothing built).
- Private bucket and signed URLs (only if the catalogue must be hidden from non-sellers).

**Accepted limitations:**
- A signed-in seller calling the Storage API directly can store a 1 MiB image of any dimensions (bucket size and MIME limits still apply). Documented in `SECURITY-REVIEW.md`.
- Public photos are viewable by anyone with the exact URL.
- Orphan objects can exist (failed steps, tab closed mid-upload) until cleaned manually.
- HEIC photos are rejected.
- Last write wins on unrelated product fields, as already documented; image changes use compare-and-set.

## 13. Risks

| Risk | Mitigation |
|---|---|
| Public photos visible by URL | Accepted; nothing sensitive; reversible to private |
| Orphans | Row-first ordering never breaks references; manual report; small files |
| Late upload attaches after cancel | Cancellation token, commit point at Saving, delete-on-late-completion, race tests |
| Deleting a referenced object | Database delete policy plus orchestrator only deletes paths it owns; pgTAP and concurrency tests |
| Client validation bypassed | Bucket limits, path policy, CHECK, trusted seller model |
| Phone memory or slow large photos | Source cap, resize on decode, 640 px output |
| Safari WebP encode | Output-type check and JPEG fallback |
| `create_product` returns no variant ids | One read by SKU after create (SKUs are unique); `create_product` stays unchanged |
| Cloud storage and egress | Check plan limits before any Cloud use; small immutable cached files |
| M4 POS grid performance | Lazy fixed-size boxes; add a thumbnail rendition only if measured |

## 14. Future: CSV/Excel image import (design only)

`product_image_url` and `variant_image_url` are only **sources to fetch once**. The stored value is always our own `image_path`; external URLs are never permanent references (links rot, content can change, hotlinking leaks viewers, arbitrary fetching is an attack surface).

Safest first option: upload the image files together with the sheet **in the browser**; each file runs through the same validate, downscale, upload, attach pipeline. No server-side fetch, no SSRF.

If fetching by URL is required it must run in an **Edge Function** (a real reason for a backend piece), owner-triggered, with: https only and no credentials in the URL; DNS resolution and blocking of private, loopback, link-local and metadata addresses, re-checked on every redirect with a redirect cap; connect and total timeouts and a streaming size cap that aborts the download; per-import row and concurrency limits; format taken from magic bytes (not `Content-Type`); decode and re-encode with the same 640 px rule (strips metadata, neutralises polyglots); store under our path scheme and set `image_path` with the same compare-and-set rule; a per-row result report that is the only place the original URL is kept; idempotent re-runs. No schema is added for this now.

## 15. Open conflicts and questions

None blocking. Items to confirm during implementation:

1. `docs/development-roadmap.md` does not exist; the roadmap is `ARCHITECTURE.md` section 11 and was updated there instead of creating a duplicate file.
2. `STAGING-DEPLOYMENT.md` A4 currently expects three migrations; it becomes four when M3b is built. The new bucket checks are added as A5b now, and A4 is to be updated when the migration exists.
3. The orphan-report SQL in `OPERATIONS.md` is a draft until it has been executed against the local database in step 12.

## 16. Results (local only, 2026-12-23)

Everything ran against the local stack. Nothing was run on Cloud, Staging or Production.

**Executed and passed**

| Check | Result |
|---|---|
| `supabase db reset` with the new migration `20260101000300_product_images.sql` | applied |
| pgTAP (`supabase test db`) | **246/246** (01: 27, 02: 97, 03: 72, 04 new: 50) |
| Storage API script (`npm run db:test:storage`, part 1) | **18/18**: valid upload, 1 MiB and MIME limits, wrong path, anon upload/list/delete, overwrite refused, referenced file kept, unreferenced deletable, variant image untouched by product clear, store-assets unchanged |
| Image replacement race (part 2) | **8/8** rounds: exactly one winner, loser's file removed, replaced file removed, referenced file kept |
| Vitest (`npm run check` from `D:/...`) | **18 files, 132 tests**, lint, typecheck and build clean. New: 49 domain/orchestrator tests, 9 render tests |
| Headless Chrome (scratch script, not committed) | **36/36**: select = preview and zero Storage writes; cancel and navigate-away = zero writes; text file renamed .jpg rejected; save uploads one 640 px WebP; fallback shown for variants without photos; removing the product photo leaves the variant photo and shows the placeholder on the others; failed upload then Retry; **cancel during a held upload: no image_path change, object deleted**; offline disables controls; missing file shows the placeholder; create form uploads only after the product exists; no horizontal overflow at 390 px |
| Orphan report SQL (`OPERATIONS.md`) | executed locally, lists unreferenced objects |

**Defect found by the new tests and fixed:** in the storage policies a bare `name` resolved to the products/variants `name` column inside the subqueries (see `SECURITY-REVIEW.md`). The migration now uses `objects.name`.

**Deviations from this plan (decide if you want them changed)**
- **AddVariant has no photo picker.** A new variant gets its photo from its own row right after it is added. Variant photos are available on the edit page and on the create form (multi-variant mode).
- **Preparing happens at selection time** (validate, shrink, preview). Save then shows Uploading and Saving. This matches requirement C (select is not upload).
- **Decoding uses `createImageBitmap` on the full image, then a canvas resize**, not resize-on-decode, because the size is needed first. The 10 MB and 12 MP caps bound the memory used.
- `database.types.ts` was edited by hand (six `image_path` lines) instead of committing the unformatted generator output, which would have rewritten the whole file.
- The `ProductCard` equal-size render test was not written (the card needs inventory context); the `ProductImage` placeholder-vs-photo box test and the browser run cover it.

**Not tested**
- Cloud/Staging (A5b checklist not run), real phones and cameras, iOS HEIC, real Safari WebP encoding (only a stubbed-encoder unit test), light mode, screen readers, a tab closed mid-upload, negative controls for the storage policies other than the defect above, and the GSAP animation timing of the new cards.
- Two test products (`Photo Test Zine`) and a few orphan objects remain in the local database from the browser run; `db reset` clears them.

**Checklist status:** steps 1 to 12 done except the AddVariant item in step 7 (see deviations). Cloud deployment is a separate, not yet approved step.
