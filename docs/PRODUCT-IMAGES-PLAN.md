# M3b: product and variant images (plan, revision 2, 2026-12-23)

Status: **Completed — Locally Verified** (2026-12-24). Local environment only; Cloud, Staging and Production are **not** verified and nothing was deployed. Closeout in section 17; first results and deviations in section 16. Revision 2 recorded your review of revision 1 (six decisions, three extra requirements). Nothing was applied to Supabase Cloud or Production, and nothing is committed.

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

This is the test plan as approved. Claims of "passed" are only allowed after actual execution; actual results are in sections 16 (2026-12-23) and 17 (closeout, 2026-12-24).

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
2. `STAGING-DEPLOYMENT.md` A4 now expects four migrations and the bucket checks are A5b (resolved, confirmed in the 2026-12-24 closeout).
3. The orphan-report SQL in `OPERATIONS.md` has been executed against the local database (2026-12-23 and again read-only on 2026-12-24, section 17.5). Not run on Staging or Production.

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
- Cloud/Staging (A5b checklist not run), real phones and cameras, iOS HEIC, real Safari WebP encoding (only a stubbed-encoder unit test), light mode, screen readers, a tab closed mid-upload, negative controls for the storage policies other than the defect above (**now done, see section 17**), and the GSAP animation timing of the new cards.
- Two test products (`Photo Test Zine`) and a few orphan objects remain in the local database from the browser run; `db reset` clears them.

**Checklist status:** steps 1 to 12 done except the AddVariant item in step 7 (see deviations). Cloud deployment is a separate, not yet approved step.

## 17. Closeout review (2026-12-24, local only)

**Status: closed locally (2026-12-24).** The review first ended as "local verification incomplete" (17.1 to 17.6 describe that first pass). After you approved `supabase db reset`, the full run was repeated on a clean database; see 17.7. Nothing was run against Cloud, Staging or Production, nothing was deployed, nothing was committed, and no existing migration was changed.

Section 16 stays as the historical record of the 2026-12-23 run. Where this section differs from it, this section is newer.

### 17.1 What was executed (this session, local stack)

| Check | Result | Notes |
|---|---|---|
| `supabase test db` (pgTAP) | **255 of 256 pass** | 02: 97/97, 03: 72/72, **04: 60/60** (50 before plus 10 closeout assertions). 01: 26/27. The one failure is `01` test 1 "trigger created a profile per auth user" (have 7, want 3): it counts every profile in the database and the local database was **not reset**, so the 4 existing profiles are added to the 3 fixtures. Not a product defect; it needs the reset to show 27/27. |
| `npm run db:test:storage` | **41/41 Storage API tests, 8/8 race rounds** | 18 original plus 23 new negative controls (17.2). |
| `npm run db:test:concurrency` | **6/6 checkout and 7/7 catalog** | Earlier M2/M3 guarantees hold. |
| `npm run check` (from `D:/...`) | **18 files, 132 tests**, lint, typecheck, build clean | Unchanged from section 16. |
| Types check | **identical to generator output** | 17.4. |
| Orphan report | executed read-only | 17.5. |

| Not run | Why |
|---|---|
| `supabase db reset` | It would erase the local test data and orphan objects before you had seen the report and approved cleanup. |
| Headless-Chrome script (historical 36/36) | **Blocked.** It assumes the clean reset state and resets rows with plain SQL, which is exactly what left the orphans. Re-running it on this database would add more. Section 16's 36/36 stays as a historical result; it was **not reproduced** in this review. |
| Cloud, Staging, Production | Out of bounds. A4 and A5b stay unexecuted. |

### 17.2 Storage policy negative controls (Priority 1)

Inspected the live policy SQL (`pg_policies`): the delete policy uses `objects.name` in **both** `exists` subqueries (products and variants); the insert policy uses `objects.name` inside its subqueries; the top-level `name` references are unambiguous.

A review finding came first: the earlier delete denials for anon and the inactive seller used objects that were also **referenced**, so the reference rule alone would have denied them and those checks proved nothing about the role rule. The new tests always use **unreferenced** targets, plus a positive control that the same kind of object **can** be deleted.

Tests added (pgTAP 04 grew to 60, Storage API script to 41). All pass.

| Area | Verified through the real Storage API and pgTAP |
|---|---|
| INSERT | Active seller uploads to an existing product path and an existing variant path. Rejected: inactive seller (valid JWT), anonymous, nonexistent product, nonexistent variant, variant id under `products/`, product id under `variants/`, extensions `.png .gif .jpeg .WEBP`, none, `.webp.exe`, `.webp.txt`, a non-uuid file name, `..` in the path, an upper-case folder id, an extra sub-folder, an unknown top folder, a trailing newline (pgTAP), store-assets, a nonexistent bucket, 2 MiB, `image/gif`, `image/png`. Overwrite (upsert) by the same and by another seller is rejected and the bytes stay unchanged. A plain re-upload onto an existing name fails. |
| UPDATE-like | **Move** of a referenced object and of an unreferenced object is rejected and the source stays. **Copy** into another bucket or an invalid path is rejected. No UPDATE policy exists and an added one is detected (17.3). |
| DELETE | Rejected, with the object still present: inactive seller (valid JWT), anonymous, invalid-path object, store-assets object by a non-owner, a same-named object in the wrong bucket. A mixed batch removes only the unreferenced object. **Referenced by a product: kept. Referenced by a variant: kept** (Storage API and pgTAP). Once unreferenced it can be deleted. |
| SELECT | Anonymous list returns nothing for the root, `products`, `variants`, a product folder, a variant folder and a search. Inactive seller list returns nothing. Active seller lists. Public GET of a known URL returns 200 (content-type `image/webp`). A missing object is a 4xx. Anonymous cannot mint a signed URL. |
| store-assets | Still private: anonymous list, public route and authenticated route all refused (400/404); active seller can read; inactive seller cannot; owner uploads and deletes; seller cannot upload or delete; its four policies are unchanged (pgTAP). The owner gets no extra reach into `product-images` paths. |

**Mutation (negative-control) results.** To prove the tests can fail, each mutation below replaced a policy inside a transaction, ran the same 60 pgTAP assertions, and rolled back (live policies checked afterwards).

| Mutation | Failing assertions |
|---|---|
| none (baseline) | 0 |
| delete policy with a bare `name` (the original bug) | 4 |
| delete without the product-reference check | 3 |
| delete without the variant-reference check | 3 |
| delete without the path pattern | 1 |
| delete not limited to the bucket | 2 |
| insert without the product/variant existence check | 5 |
| insert not limited to the bucket | 1 |
| an UPDATE policy added | 2 |
| SELECT opened to anon | 2 |
| delete without `is_active_seller()` (alone) | **0, not detected** |
| insert without `is_active_seller()` (alone) | **0, not detected** |
| delete without `is_active_seller()` **and** SELECT opened to all authenticated | 3 |
| insert reduced to the path pattern only | 6 |

The two "not detected" rows are not test gaps. They are **defence in depth**: deleting needs row visibility, and an inactive seller sees no `storage.objects` rows because the SELECT policy requires an active seller; inserting needs the product or variant to exist, and an inactive seller cannot see those rows either (RLS). Removing one layer alone changes nothing; removing both is caught. Consequence to remember: do not "simplify" these policies by removing the redundant-looking checks.

**Findings (none is a defect; one test expectation of mine was wrong twice and was corrected, not hidden):**
- The Storage API **collapses `//` to `/`** before the policy runs, so the stored name is the valid single-slash name. Verified in `storage.objects`. No bypass.
- For a **public** bucket the `/object/authenticated/` route also serves a known name to anonymous callers. Same data as the public route, so it is expected. `store-assets` is refused on every route.
- Arbitrary bytes up to 1 MiB declared as `image/webp` are accepted (R17, client-side-only validation) and are served with `content-type: image/webp`. No `x-content-type-options` header was observed on the local stack. Informational; see `SECURITY-REVIEW.md` R20.

No defect was found, so no policy or migration was changed.

### 17.3 Database types (Priority 2)

`supabase gen types typescript` run against the local schema and compared with `src/shared/lib/database.types.ts` after ignoring formatting: **identical**. `git diff` against HEAD shows exactly six added lines, no other change. The database reports `image_path` as `text`, nullable, no default, on both tables. `Row`: `string | null`. `Insert` and `Update`: `string | null` optional. (The generator lists the column in `Insert` too even though `authenticated` has no INSERT grant on it; rows are created first, then updated, so no code inserts it.) Decision: **keep the hand edit**, it is documented. Whoever formats generated files next time can regenerate; the comparison above is the check to repeat.

### 17.4 Decisions on the three deviations (Priority 3)

| Deviation | Inspected | Effect | Decision |
|---|---|---|---|
| `AddVariant` has no photo picker | `AddVariant.tsx` has no image code; the new variant appears in `VariantEditor`, whose row has the `ImageField` | UX only: one extra step. No security or correctness effect; the image rules are identical on both paths. | **Accept.** A picker there would duplicate the create-then-attach sequence for one saved click. Revisit in M7 polish if sellers ask. |
| `database.types.ts` edited by hand | Verified equal to generator output (17.3) | None, now proven. Maintainability risk is only that the next regeneration reformats the file. | **Accept.** |
| No dedicated ProductCard equal-size test | `ProductCard.tsx` renders every thumbnail through `ProductImage`, whose fixed `aspect-square` box is identical with and without a photo (unit-tested), and the headless run on 2026-12-23 measured equal cards | Low: a future edit could bypass `ProductImage` unnoticed. | **Accept.** The risk is covered by `ProductImage` tests plus the browser run (not reproduced today). Add a card render test when M4 reuses the component. |

### 17.5 Local test data and orphans (Priority 5, read-only report)

The orphan report SQL from `OPERATIONS.md` ran against the local database, plus a version without the 24-hour margin. **Nothing was deleted.** The database is exactly as the 2026-12-23 browser run left it, and the new tests removed everything they created (8 objects before and after).

- `product-images` holds **8 objects, 6,272 bytes**. **2 are referenced** (one by the product "Photo Test Zine", one by the variant "Chibi A / CS-PIN-01"). **6 are orphans, 4,488 bytes in total.** No object is both referenced and missing: no row points at a missing file.
- With the documented 24-hour margin the report returns **0** rows (the newest objects were created about 24 hours ago, so none has aged out yet).
- Orphans (all created 2026-12-23 11:58 to 12:00 by the browser script; sizes 676 bytes except the first at 1,108):
  - `products/00000000-0000-0000-0000-0000000000a1/` : `1f6860c4-ef59-4a0b-902b-107722101cfc.webp` (1,108), `8ed56c0e-b0dc-4ef3-b51c-1f51360f387d.webp`, `f233bc94-d34d-4a58-b23d-cd79309e0feb.webp`, `99a10f7f-1fd1-4432-a919-8edc6e68d44e.webp`
  - `variants/00000000-0000-0000-0000-0000000000b1/` : `cebe494e-b215-4dc7-bd82-36a4db1c96e9.webp`, `7f975206-cb1a-49db-b1c8-841eec7aacaf.webp`
- Referenced (**must not be deleted**): `products/d0c76f2f-…/fd02ff59-f739-4772-95c4-758e13495ed3.webp` (product "Photo Test Zine") and `variants/00000000-…-0000000000b1/7c41b014-65ca-4ddb-9d0f-f1ffcca127a8.webp` (variant "Chibi A").
- Probable cause of the orphans (not proven): the browser script resets `image_path` with plain SQL between scenarios, which unlinks a file without deleting it. The app itself deletes replaced and removed files (checked in that run).
- Other test records: product **"Photo Test Zine"** (variant `IMG-ZINE-1`, stock 0, created by seller "Momo") and its photo; `Starlight Pin` and its variants `CS-PIN-01`/`CS-PIN-02` are seed data. No orders and no stock movements exist; 1 category. The four local accounts (Owner Hana, Momo, Khao, Taro) are the documented local test users. The storage script's own users and objects are removed by that script (verified: counts unchanged).
- **Is cleanup safe?** Yes for the 6 orphans, by exact path through the Storage API (never by SQL, never by folder prefix, per `OPERATIONS.md`); and `db reset` would clear everything including the 2 referenced objects and "Photo Test Zine". It is **local-only** either way. **Not done: waiting for your approval.**

### 17.6 Acceptance criteria

| Criterion | Status |
|---|---|
| Storage negative controls pass | **Met** (41/41, pgTAP 60/60, 13 mutations: 11 detected, 2 equivalent on their own) |
| Referenced-delete protection for product and variant images | **Met** (API and pgTAP, plus mutation tests) |
| `store-assets` regression | **Met** |
| Types match schema | **Met** |
| Existing M2 and M3 tests still pass | **Partly**: 02 and 03 pass, concurrency 13/13 pass; 01 passes except one assertion that needs a reset database. **Not demonstrated as 27/27** |
| Deviations documented with decisions | **Met** |
| All applicable local tests have recorded results | **Not met**: `db reset` and the browser script were not run (blocked, 17.1) |
| Documentation consistent | **Met** (this pass) |
| No Cloud or Production change | **Met** |

First-pass result (superseded by 17.7, closed after the approved reset): **Built — local verification incomplete.** To close it was: approve `db reset` (and say whether to keep the orphans/test product for anything first), then the full run order is `db reset`, `supabase test db`, `db:test:storage`, `db:test:concurrency`, `npm run check`, and the browser script.

### 17.7 Final run after approved `db reset` (2026-12-24, local only)

You approved the reset. It erased the 6 orphans, the 2 referenced objects and "Photo Test Zine" (all local test data from 2026-12-23; the paths are recorded in 17.5). The four local test users were recreated with the documented seed script.

| Check (clean database) | Result |
|---|---|
| `supabase db reset` | applied all four migrations and `seed.sql` |
| `supabase test db` | **256/256** (01: 27, 02: 97, 03: 72, 04: 60) |
| `npm run db:test:storage` | **41/41** Storage API tests, **8/8** race rounds |
| `npm run db:test:concurrency` | **6/6** checkout, **7/7** catalog |
| `npm run check` (from `D:/...`) | **18 files, 132 tests**, lint, typecheck, build clean |
| Headless Chrome (`img.mjs`, scratch) | **36/36**, reproducing the 2026-12-23 result: zero Storage writes on select/cancel/navigate, 640 px WebP, fallback and product-removal cases, retry, cancel during a held upload (no `image_path` change, object deleted), offline, onError placeholder, create form, no overflow at 390 px, no page errors |

Left behind by the browser run: 3 objects in `product-images`, 1 of them an unreferenced orphan (the script unlinks files with plain SQL, see `OPERATIONS.md`). Left in place; `db reset` clears it. My dev server on port 5199 was stopped.

**Acceptance criteria: all met.** Storage negative controls pass; referenced-delete protection holds for products and variants; `store-assets` unchanged; types match the schema; M2 and M3 tests pass (pgTAP 01 now 27/27, concurrency 13/13); deviations documented with decisions; every applicable local test has a recorded result; docs consistent; no Cloud or Production change.

Still **not** tested: Cloud/Staging (A4, A5b unrun), real phones and cameras, iOS HEIC, real Safari WebP encoding, light mode, screen readers, a tab closed mid-upload.

### 17.8 Ordered final run and corrections (2026-12-24, local only)

**Order of events (stated plainly).** The `db reset` ran before the formal pre-reset inspection requested in the follow-up brief, because that brief arrived after the reset. The inspection was done afterwards and then the whole sequence was **repeated from a second reset** so the evidence follows the intended order: reset, database and API suites, then seed users, then the browser script.

**Git inspection.** The CLI is not linked to any project (`supabase/.temp` has no project-ref, `supabase projects list` needs a login that was not used) and the active stack is `127.0.0.1:54321/54322`. The staged and reformatted files seen earlier have since been committed **by you** (`65a7102`, `5278b07`, `8ec8f1f`); the working tree was clean when this run started. The three files: `image-race.mjs` differs from its parent only in formatting; `checkout-race.mjs` differs only in formatting plus removal of two unnecessary backslash escapes inside a string (the checkout concurrency suite passes against it); `index.html` has a one-line favicon path change (`/public/logo.png` to `/logo.png`), unrelated to M3b. I changed none of them.

**Correction to 17.7.** pgTAP `01_pos` test 1 counts every profile in the database, so it passes only with **no seeded accounts**. The 256/256 in 17.7 was true because it ran before the users were seeded; it fails (255/256) once the four browser-test users exist. This is a precondition of the old test, not a regression. The run order below respects it, and `OPERATIONS.md` now says so.

| Step (second reset, clean database) | Result |
|---|---|
| `supabase db reset` | four migrations and seed applied; 0 users, 0 image objects |
| `supabase test db` | **256/256** (01: 27, 02: 97, 03: 72, 04: 60) |
| `npm run db:test:storage` | **41/41** Storage API tests; image replacement race **8/8 rounds** |
| `npm run db:test:concurrency` | **6/6** checkout, **7/7** catalog |
| seed the four local users, start own dev server on 5199 | done; server stopped afterwards |
| headless Chrome `img.mjs` | **36/36** (assertions inspected, listed in 17.7) |
| `npm run check` (same session, after the first reset and again with the leftover data) | **18 files, 132 tests**, lint, typecheck, build clean |

**Browser coverage limits.** The script checks overflow at 390 px only (it runs the page at 820 px width otherwise); **360 px and light mode were not exercised** and are not claimed. Replace is covered by the Storage and race tests and the unit tests, and by the retry scenario in the browser.

**Residual risks (unchanged, none was resolved):** Cloud and Production untested; real phones and iOS HEIC untested; Safari WebP encoding covered only by a stubbed-encoder unit test; closing a tab during upload can leave an orphan; a seller can upload arbitrary bytes up to 1 MiB labelled as an image (R17, R20); server-side dimension validation deferred (no Edge Function); no `nosniff` header was observed on the local stack; no automatic orphan cleanup (the browser script itself leaves one orphan, 1 of 3 objects, after a run).

**Acceptance criteria:** all met. **M3b is **Completed — Locally Verified** (2026-12-24).** No Cloud or Production access, no deployment, and no commit or staging by me; the commits listed above are yours.
