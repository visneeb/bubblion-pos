import { imagePath, type ImageExt, type ImageKind } from "./image";

/** Where a new object goes: a product/variant folder, or a caller-supplied path (the PromptPay QR). */
export type SaveTarget =
  | { kind: ImageKind; ownerId: string; storeId: string }
  | { pathFor: (imageId: string, ext: ImageExt) => string };

// The save/remove sequences with their I/O injected, so every failure path is testable without Supabase.
// Order matters: upload, then change the row (compare-and-set), then delete the old file. The row is the source
// of truth, so a failed delete only leaves an orphan and never a broken reference.
export type ImageDeps = {
  /** Upload a new, never-overwritten object. Throws on failure. */
  upload: (path: string, blob: Blob) => Promise<void>;
  /** Set image_path to `next` only if it is still `expected`. Resolves true when a row changed. */
  commit: (next: string | null, expected: string | null) => Promise<boolean>;
  /** Best-effort delete. Resolves false when the file could not be removed. */
  remove: (path: string) => Promise<boolean>;
  newId: () => string;
};

export type ImageSaveCode = "UPLOAD_FAILED" | "IMAGE_CHANGED";
export class ImageSaveError extends Error {
  code: ImageSaveCode;
  constructor(code: ImageSaveCode, cause?: unknown) {
    super(code, { cause });
    this.code = code;
  }
}

export type SaveOutcome =
  | { status: "saved"; path: string; cleanupFailed: boolean }
  | { status: "cancelled" };

export async function saveImage(
  a: SaveTarget & {
    blob: Blob;
    ext: ImageExt;
    /** The saved path at the time the user started (null when there was none). */
    currentPath: string | null;
    deps: ImageDeps;
    /** Checked before uploading and after the upload settles. Not consulted once saving has begun (commit point). */
    isCancelled: () => boolean;
    onStep?: (step: "uploading" | "saving") => void;
  },
): Promise<SaveOutcome> {
  const { deps } = a;
  if (a.isCancelled()) return { status: "cancelled" };

  const id = deps.newId();
  const path =
    "pathFor" in a
      ? a.pathFor(id, a.ext)
      : imagePath(a.storeId, a.kind, a.ownerId, id, a.ext);
  a.onStep?.("uploading");
  try {
    await deps.upload(path, a.blob);
  } catch (cause) {
    throw new ImageSaveError("UPLOAD_FAILED", cause);
  }
  // A late response must not attach anything after the user cancelled: drop our own new, unreferenced file.
  if (a.isCancelled()) {
    await deps.remove(path);
    return { status: "cancelled" };
  }

  a.onStep?.("saving");
  let changed: boolean;
  try {
    changed = await deps.commit(path, a.currentPath);
  } catch (e) {
    await deps.remove(path);
    throw e;
  }
  if (!changed) {
    await deps.remove(path);
    throw new ImageSaveError("IMAGE_CHANGED");
  }
  // Only the file this change just unlinked is ever deleted here; the database refuses referenced ones anyway.
  const cleanupFailed = a.currentPath
    ? !(await deps.remove(a.currentPath))
    : false;
  return { status: "saved", path, cleanupFailed };
}

/** Clears one row's image_path. Never touches any other row (a product's variants keep their own images). */
export async function removeImage(a: {
  currentPath: string;
  deps: Pick<ImageDeps, "commit" | "remove">;
}): Promise<{ cleanupFailed: boolean }> {
  const changed = await a.deps.commit(null, a.currentPath);
  if (!changed) throw new ImageSaveError("IMAGE_CHANGED");
  return { cleanupFailed: !(await a.deps.remove(a.currentPath)) };
}
