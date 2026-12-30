# Storage Backup and Restore: Design Specification (Revision 1)

> **Status: DESIGN SPECIFICATION ONLY. This is not implemented tooling.**
> **No backup exists and no restore has been tested.** Nothing in this document has been executed.
> Evidence labels: **[SRC]** verified from source, **[HIST]** historically observed, **[INF]** inferred, **[NV]** not verified, **[EXP]** requires a runtime experiment, **[REC]** recommendation.
> Unverified assumptions are not facts. The choice between S1 and S2 (section 7) and between legacy PNG options A, B and C (section 9) is **not made** here.

## Revision history
| Rev | Source | Change |
|---|---|---|
| 0 | M6D-3C | Original design. |
| 1 | M6D-3D (this document) | Corrections C1–C9 incorporated. Defects D1–D10 mapped (section 12, correction matrix). |

## Scope and non-goals
This specification governs a **backup and restore rehearsal** of PostgreSQL data plus Storage bytes for the Local Dev stack. It describes no implemented tooling and no completed backup. **No backup exists and none has been restore-tested.**

Architecture decisions kept from M6D-3C:
- PostgreSQL dump, plus Storage bytes downloaded through the Storage API, plus a manifest.
- Restore without relying on original `storage.objects` rows.
- Re-creation of objects through the isolated clone's Storage API.
- Verification against the manifest and the application references.
- A maintenance window by people, with no new lock feature.

---

## 1. Facts and their status
- [SRC] `products.image_path` and `product_variants.image_path` refer to the `product-images` bucket. `settings.promptpay_qr_url` refers to `store-assets` (`src/features/settings/api/qr.ts:14`, `src/features/cart/api/promptpay.ts:4`, ARCHITECTURE:124).
- [SRC] Allowed path shapes (`supabase/migrations/20260101000604_store_authorization.sql:480–490`):
  - `[<store-id>/]products/<product-id>/<uuid>.(webp|jpg)`.
  - `[<store-id>/]variants/<variant-id>/<uuid>.(webp|jpg)`.
  - `<store-id>/promptpay/<uuid>.(webp|jpg)`.
  - The literal `promptpay/test-qr.png`.
- [SRC] Buckets are created by migrations 0000, 0300 and 0500:
  - `product-images`: public, 1 MiB, webp and jpeg.
  - `store-assets`: private, 1 MiB, webp and jpeg after 0500.
- [SRC] No foreign key points from an application table to `storage.objects`. `profiles.id` references `auth.users` with `on delete restrict` (`20260101000000_schema_rls.sql:11`). The trigger `on_auth_user_created` fires after insert on `auth.users` (`20260101000000_schema_rls.sql:142`). The migrations create no extensions.
- [SRC] The Storage API trusts the declared content type and does not check the bytes (`supabase/tests/storage/product-images.mjs:585–603`).
- [HIST] 2026-12-24 baseline: four objects (three in `product-images` under unprefixed `products/` and `variants/` paths, and `store-assets` `promptpay/test-qr.png`, 1,363 bytes). This is **not** the current state.
- [HIST] Restores of full `pg_dump -Fc` dumps produced about 33–42 errors in `realtime`, `vault` and extension objects (ARCHITECTURE:324). A recorded error file exists at `D:\Coding\Bubbion\POS_local_backups\m6b1\m6b2.restore.err` (17,575 bytes).
- [HIST] Dev runtime (2026-12-27 inventory): project `POS`, Storage image v1.112.34, named volume `supabase_storage_POS` mounted at `/mnt`, network `supabase_network_POS`, CLI 3.8.0.
- [INF] The application does not depend on the original Storage object ids, owners, versions or timestamps (no reference found; only a baseline hash and an orphan-age report use them).
- [NV]/[EXP] Everything about Storage API pagination, response fields, ordering, upload-over-existing behavior, service-role handling of MIME limits, volume layout, and the second project's isolation.

## 2. Run status machine and atomic completion (C1)
**Statuses** (one value, stored in a `status` file inside the run directory, written last and atomically):

| Status | Meaning |
|---|---|
| `IN_PROGRESS` | The run directory exists and no status file has been finalized. Default for any directory without a status file. |
| `FAILED` | The run stopped on an error. Kept for diagnosis, never used. |
| `INCOMPLETE` | The run was interrupted (process ended, power loss, missing marker). |
| `COMPLETE` | All completion criteria below are met. **Not verified.** |
| `INTEGRITY_FAILED` | A verification pass found a mismatch. Unusable. |
| `INTEGRITY_VERIFIED` | All integrity criteria are met. Still **not** proven restorable. |

**Rules:**
- A run writes into a staging directory named by the run id. Files are written with a temporary name, flushed, then renamed.
- The manifest is written as `manifest.json.tmp`, then renamed to `manifest.json`, then its SHA-256 is written to `manifest.json.sha256`. A manifest without its hash file is untrusted.
- The status file is the **last** thing written. Transitions only go forward: `IN_PROGRESS → COMPLETE → INTEGRITY_VERIFIED`, or to `FAILED`, `INCOMPLETE` or `INTEGRITY_FAILED` from any state. A status is never edited back.
- A retry is always a **new run id**. Resuming is not permitted unless a later specification proves hashes of the earlier files.
- **Restore refuses any backup whose status is not `INTEGRITY_VERIFIED`.** The restore tool reads the status file itself, not the folder name, and refuses if the status file is missing or the manifest hash does not match.
- Atomic rename behavior on this file system is [NV]/[EXP] (experiment E10).

## 3. Manifest (schema version 2) (C2, C3, C8, C9)
UTF-8 JSON, exact case-sensitive paths, no normalization. All values below are placeholders.

```
{
  "schemaVersion": 2,
  "runId": "<uuid>",
  "createdAt": "<ISO-8601 with offset>",
  "timezone": "<IANA name>",
  "source": { "projectId": "POS", "apiPort": <int>, "dbPort": <int>, "cliVersion": "<observed>", "storageImage": "<observed>" },
  "database": {
    "dump": { "file": "db/<name>.dump", "bytes": <int>, "sha256": "<hex>" },
    "excludedData": ["storage.objects"],            // only if the S1 experiment confirms the exclusion
    "migrationHistoryVersion": "<observed>",
    "crossCheckSnapshot": { "method": "<see section 4>", "takenAt": "<ISO-8601 with offset>", "txid": "<if available>" }
  },
  "buckets": [ { "id": "...", "public": <bool>, "fileSizeLimit": <int>, "allowedMimeTypes": [ ... ] } ],
  "objects": [
    {
      "bucket": "...", "path": "<exact>",
      "bytesDownloaded": <int>, "bytesListing": <int|null>, "bytesDatabase": <int|null>,
      "sha256": "<hex of downloaded bytes>",
      "contentTypeListing": "<string|null>", "contentTypeDownload": "<string|null>", "extension": "<from path>",
      "contentTypeDisagreement": <bool>, "disagreementAccepted": <bool|null>,
      "informational": { "id": "...", "owner": "...", "createdAt": "...", "metadata": { } },
      "file": "objects/<bucket>/<sha256>"
    }
  ],
  "enumerations": { "first": { "count": <int>, "digest": "<hex>" }, "second": { ... }, "database": { ... } },
  "totals": { "objects": <int>, "bytes": <int> }
}
```

- **Local layout:** `<backup-root>/<runId>/{db,objects,manifest.json,manifest.json.sha256,status}`. Object files are content-addressed, and the real bucket and path exist **only** in the manifest. Restore reads bucket and path from the manifest, never from a file name. The backup root is outside the repository.
- **Content types (C2):**
  - The listing value, the download value and the extension are stored separately. No one is authoritative about the bytes. Bytes and SHA-256 from the downloaded stream are authoritative for integrity.
  - On disagreement: set `contentTypeDisagreement`, stop and ask. The backup stays below `INTEGRITY_VERIFIED` unless you accept that object (`disagreementAccepted`). For restore upload, the listing value is the default declaration, since that is what the original upload declared [INF]. Whether the two can disagree at all is [EXP] (E2).
  - A size mismatch between downloaded bytes, listing and database is a failure, not a warning.
- **Duplicates and collisions (C8):**
  - Two entries with the same `bucket + path` are a **failure** (enumeration defect).
  - Two paths in the same bucket that differ only by case are a **failure** on a case-insensitive target, and are flagged on any target.
  - The same path in two different buckets is **legitimate**.
  - Identical SHA-256 at different paths is **legitimate and informational**. The manifest never deduplicates entries, and lists both paths.
  - Content-addressed files may be shared by identical bytes. Each path still has its own manifest entry.

## 4. Backup procedure (C1, C3, C4, C9)
Tags: [REC] recommendation, [EXP] needs an experiment.
1. [REC] Maintenance window by people: no sales, no image changes. No technical lock exists.
2. [REC] Confirm no in-flight work. The exact check is an open question (Q6).
3. Create the run directory with status `IN_PROGRESS`.
4. Take the database dump. Record size, SHA-256 and migration history version.
5. **Database cross-check snapshot (C9):** record exactly how and when the Storage metadata and the application references were read (method, timestamp with offset, and a transaction id if the method provides one). Candidate methods: read from the dump after restoring it into the isolated clone, or a single read-only transaction on the source. Which one is acceptable is open (Q5), because the first reads a state older than the downloads, and the second touches Dev. The manifest records which was used.
6. Enumerate buckets, then objects (pass 1) with explicit pagination (section 5).
7. Download each object to a temporary file, hash while streaming, then rename.
8. Enumerate again (pass 2) with the same procedure.
9. Compare (section 5), write the manifest atomically, set `COMPLETE`.
10. Run the integrity verification pass, then set `INTEGRITY_VERIFIED` or `INTEGRITY_FAILED`.

**Not a point-in-time snapshot (C4).** The dump, the downloads and both enumerations happen at different moments, and no shared snapshot mechanism ties database and Storage together.

## 5. Enumeration, pagination and cross-source checks (C3, C4)
- The Storage API's pagination contract is **[NV]/[EXP]**. This specification does not state default page size, ordering, recursion behavior or response fields.
- Required behavior of the tooling:
  1. List all buckets first, and compare with the expected two. An unexpected or missing bucket fails the run.
  2. List each bucket recursively, folder by folder, with an explicit page size and offset, until an empty page (the exact end condition is established by experiment E1).
  3. Record each page's offset and the names it returned. **Repeated page:** the same names returned for a different offset. **Gap:** a page shorter than requested followed by further results. Either fails the pass.
  4. After the pass, detect duplicate `bucket + path` entries.
  5. **Database cross-source:** compare the sorted `(bucket, path, size)` list from the API with the same list from the database `storage.objects` read at the cross-check snapshot (section 4, step 5). They must be equal per bucket.
- **The second enumeration is a change detector, not proof of consistency.** It detects added, removed or resized objects between the two passes. It does **not** detect: an object replaced by same-name, same-size bytes; a change after an object's download that leaves the second listing unchanged; a mismatch between the database and Storage at one instant; or an omission that both passes share.
- **Evidence required to claim enumeration complete:** API pass 1 equals API pass 2 equals the database list per bucket (count and sorted triples), no repeated or missing pages, no duplicates, and all buckets accounted for. If the database source is unavailable, completeness is **not claimed**.

## 6. Reference and integrity rules (C8)
- Every non-null `products.image_path` and `product_variants.image_path` must match exactly one object in `product-images`, by exact string equality (no trimming, case change or normalization). Both Store-prefixed and legacy unprefixed forms are looked up as stored.
- Every non-null `settings.promptpay_qr_url` must match one object in `store-assets` (Store-prefixed, or the literal legacy value).
- The bucket comes from the referencing field, never from the path.
- **Missing referenced object:** failure. **Orphan object:** warning, listed, and still backed up (OPERATIONS:184 documents orphans as normal). **Duplicate path or case collision:** failure. **Identical hashes at different paths:** informational only.

## 7. Database restore strategies (C5, C6): both open
Neither is chosen. Neither is claimed to work.

**S1: full dump with `storage.objects` row data excluded.**
- Open risk [NV]/[EXP]: the clone's own Storage service creates and migrates its own `storage` schema objects. A dump restored before or after that migration may collide with, overwrite, or be overwritten by them, and the restored Storage migration history may disagree with the clone's service version.
- **Experiment E3** (on an isolated clone only): decide the order (restore before the clone's Storage service starts, or after) by observing: the restore errors, the Storage service starting and answering, the `storage` schema's migration state, and the buckets afterward.
- Pass evidence: the Storage service starts, its schema matches its own image's expectations, buckets match the manifest, no unexplained restore error, and the independent fingerprints (below) match.
- The exact dump flag for excluding table data is **not specified** here. Earlier practice used plain `pg_dump -Fc` (OPERATIONS:218). The exclusion is to be validated before use.

**S2: schema from migrations, then data import.**
- Open issue [SRC]: `on_auth_user_created` on `auth.users` (`20260101000000_schema_rls.sql:142`) creates a `profiles` row for each imported user, which would conflict with imported `profiles`. The import must either suspend the trigger, or import `auth.users` in a way that avoids it and then load `profiles` with explicit handling. Load order: `auth.users` first (`profiles.id` references it, `restrict`), then `profiles`, then Store tables.
- OPERATIONS:162 [HIST] shows an empty-database build needs hand-made default ACLs, the Supabase-managed schemas and `pgtap`. Whether S2 is practical is [NV].
- Pass evidence for E3 applies equally.

**Common to both:**
- **Extensions and default privileges:** the migrations create no extensions [SRC], so extensions come from the stack image. A fresh clone stack provides the stack defaults. Whether a full dump restores default ACLs is [NV].
- **Restore noise (C6):**
  - Keep a recorded **allow-list** of known harmless errors, from earlier restore error files and from experiment E8. Each entry has the schema, object kind and message text.
  - The tool classifies every error line. Any line not on the list is a **failure**. Exit codes alone never decide.
  - Independent post-restore **fingerprints** (all must match the dump's source): row counts of every `public` table and `auth.users`; the policy, function and trigger fingerprint used by the baseline probe (`baseline.sql`); the migration history version; and the bucket settings.
  - The fingerprint **does not** include `storage.objects` ids, since the API restore creates new ones. The baseline hash that includes ids (`supabase/migrations/20260101000600_multi_store_expand.sql:78`) must not be used after an API restore.

## 8. Restore procedure (C5, C6, C7)
All on an isolated clone, with an explicit-target guard. **Refuses any backup whose status is not `INTEGRITY_VERIFIED`.**
1. Clone identity and isolation checks (not yet proven; see E9).
2. Verify the dump, every stored file and the manifest against their hashes.
3. Restore the database by the strategy chosen after E3, then check the allow-list and fingerprints.
4. Check the buckets and the Storage policies against the manifest.
5. **Legacy PNG step, before the bulk upload (C7):** perform the chosen option's procedure and record the outcome.
6. Upload remaining objects through the clone's Storage API, without upsert, using the declared content type from the manifest.
7. Verify per-bucket counts and no extras; every object's size and SHA-256; public and private access; every application reference; Store membership rules.
8. Dispose the clone's resources by exact name, after approval.
- Upload-over-existing-row behavior, metadata preservation, and new ids/owners/timestamps are [EXP] (E5, E6). No assumption is made.

## 9. Legacy PNG: blocking decision (C7)
`promptpay/test-qr.png` [HIST] was 1,363 bytes in `store-assets`, which now allows only webp and jpeg. Whether the service role bypasses the MIME restriction is [NV]/[EXP]. **No option is chosen.** This decision blocks the rehearsal outcome.

| Option | Definition | Full recovery? | Pass criteria (all required) |
|---|---|---|---|
| A | Clone-only temporary MIME exception | Yes, if it passes | The clone's bucket change is applied and later reverted, and the revert is verified against the manifest's bucket settings; the upload succeeds through the Storage API; downloaded bytes have the same SHA-256 and size as the manifest; path is exact; the application reference and read rules (Comic Square member reads, other Store's member does not) work; **Dev's bucket was never changed** |
| B | Clone-only volume-level byte copy | Yes, if it passes | The on-disk layout is proven by experiment E7 first; the file is placed only in the **clone's** volume; the clone's Storage API serves it with the same SHA-256 and size; a corresponding row exists and its metadata is accepted; the clone's volume is confirmed different from Dev's; read rules work |
| C | Replace the QR via the owner path | **No** | Not a recovery. It changes `settings.promptpay_qr_url`, leaves the old object an orphan, and the original application state is not restored. If chosen, the manifest must record the legacy object as "not restored", and the recoverability claim must say so |

Experiment E4 (does a service-role PNG upload succeed with the current bucket settings, and with what error otherwise) must run on the clone before choosing between A and B.

## 10. Failure and recovery behavior
| Event | Behavior |
|---|---|
| Dump succeeds, an object download fails | Run → `FAILED`. Keep for diagnosis. Retry with a new run id. |
| Process terminates during download | No completion marker → `INCOMPLETE`. Never usable. |
| Manifest write interrupted | `.tmp` manifest or missing `.sha256` → untrusted → `INCOMPLETE`. |
| Second enumeration differs | Not `COMPLETE`. Report the differences, do not repair, re-run in a quieter window. |
| Stored file fails hash check | `INTEGRITY_FAILED`. Unusable. |
| Restore uploads some objects, then fails | The clone is **tainted**. Dispose it, restore again on a fresh clone. Do not resume. |
| Clone database restores but the Storage API will not start | Rehearsal **FAILED**. Nothing about Storage is established. |
| Legacy PNG upload fails | A recorded finding. The rehearsal does not pass until A, B or C is decided and verified. |

## 11. Acceptance criteria (not weakened)
**Backup complete:** unique run id and staging marker, no error; dump exists with size, SHA-256 and migration history version; bucket list and settings recorded as expected; every enumerated object downloaded, counted and hashed; enumeration 2 matches enumeration 1 on the sorted `(bucket, path, size)` list; manifest written atomically with its SHA-256; status `COMPLETE`. **Not verified.**

**Backup integrity verified:** all of the above, plus a fresh pass recomputing every stored file's SHA-256 (all match), dump and manifest hashes match; database listing equals the manifest per bucket, at a recorded snapshot and timestamp; every non-null `image_path` and `promptpay_qr_url` has exactly one matching object; no duplicate `bucket+path`, no case collision, no unexplained content-type disagreement; the legacy QR object's bytes are present or its absence is explained and accepted; status `INTEGRITY_VERIFIED`. **Not proven restorable.**

**Restore rehearsal passed:** all of the above, plus on an isolated clone: identity checks passed before every step and Dev was untouched; database restore finished with no error outside the allow-list and with matching fingerprints; the Storage service started with buckets as in the manifest; every object uploaded without overwriting and counts equal the manifest with no extras; every downloaded SHA-256 and size matches; public and private behavior as specified; every reference resolves; the legacy QR outcome is accepted; the clone was disposed by exact name after approval.

**Safe to consider Dev migration preparation:** a rehearsal passed on a backup produced by the same tooling, **and** you accepted the residual consistency limits, the legacy QR outcome and the new ids/owners/timestamps behavior. A **fresh** `INTEGRITY_VERIFIED` backup is required immediately before the Dev run. A pass on an older backup does not qualify the new one.

## 12. Correction matrix (D1–D10 → sections)
| ID | Defect | Where fixed |
|---|---|---|
| D1 | S1 ordering against the clone's Storage service | §7 (S1, E3) |
| D2 | S2 `auth.users` trigger creates duplicate profiles | §7 (S2) |
| D3 | One content-type source | §3 (C2) |
| D4 | Pagination assumed known | §5, E1 |
| D5 | Second enumeration overstated | §4 note, §5 |
| D6 | Layout/deduplication ambiguity | §3 (layout, duplicates) |
| D7 | PNG option C and MIME bypass | §9, E4 |
| D8 | Cross-check snapshot time undefined | §3 `crossCheckSnapshot`, §4 step 5, Q5 |
| D9 | No status machine | §2 |
| D10 | Noise allow-list and fingerprints missing | §7 (Common) |
| Ambiguity | Storage-service tables and bucket source in the dump | §7, E3 |

The nine required corrections C1–C9 map to: C1 §2; C2 §3; C3 §5; C4 §4–5; C5 §7; C6 §7; C7 §9; C8 §3 and §6; C9 §3–4.

## 13. Remaining open questions
- **Q1:** S1 or S2 (decided only after E3).
- **Q2:** Legacy PNG option A, B or C (after E4, and E7 for B).
- **Q3:** Where this specification should live. Resolved by creating this file, `docs/STORAGE-BACKUP-RESTORE.md`.
- **Q4:** Whether the exact dump flag for excluding `storage.objects` data works, and which exact commands to use.
- **Q5:** Which cross-check snapshot method is acceptable (clone restore of the dump, or a read-only transaction on the source).
- **Q6:** The exact quiet-check query for in-flight work.
- **Q7:** Whether the Storage service keeps required state in tables other than `buckets` and `objects`.
- **Q8:** Whether the dump restores default ACLs on this stack.
- **Q9:** Accepting new ids, owners and timestamps for restored objects.

## 14. Runtime experiment matrix
Each runs only on an isolated clone, with your separate approval.

| ID | Experiment | Pass evidence | Fail evidence |
|---|---|---|---|
| E1 | Storage API listing: pagination, ordering, recursion, fields | Documented observed behavior reproducible across two runs; repeated-page and gap detection exercised | Inconsistent paging that the checks cannot detect |
| E2 | Listing vs download content type and size | Observed values recorded for every test object | Undetected disagreement |
| E3 | S1/S2 restore order against the clone's Storage service | Service starts, schema consistent, buckets correct, fingerprints equal, no unexplained error | Collision, service failure, or fingerprint mismatch |
| E4 | Service-role PNG upload under current bucket settings | Outcome and error recorded | Not run |
| E5 | Upload over an existing row without bytes | Behavior recorded | Silent overwrite or inconsistent row |
| E6 | Fields a restored object gets (id, owner, timestamps, metadata) | Values recorded and shown not needed by the app | App-relevant field lost |
| E7 | Storage volume layout and hand-placed file serving | Layout documented, served by API with equal hash | Not served |
| E8 | Restore noise baseline | Allow-list built from observed errors | Unclassified errors remain |
| E9 | Clone isolation (volume, network, Storage-to-database binding) | Separate names, canary object appears only in clone | Any shared resource |
| E10 | Atomic rename and file-system behavior | Rename atomic, interrupted run detected | Partial file accepted |

## 15. Safety and scope
- This document is a design specification. Writing it involved no Docker, Supabase CLI, database, Storage, migration, backup or restore operation, and no Dev, Cloud, Staging or Production operation.
- The specification file location was chosen by the user: `docs/STORAGE-BACKUP-RESTORE.md`. No other existing file was modified.
- Any future experiment (E1–E10) needs its own separate approval and runs only on an isolated clone, never on Dev.

## Final verdict (specification readiness only)
**SPECIFICATION READY WITH WARNINGS.**
- The corrections are complete and internally consistent, but 9 open questions and 10 experiments remain.
- S1/S2 and the legacy PNG option remain unchosen.
- Nothing in it is verified at runtime. No backup exists and no restore has been tested.
