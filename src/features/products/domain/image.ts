// Pure rules for product and variant images (M3b). No browser, Supabase or React here.
// The path format mirrors the CHECK constraints and storage policies in migration 20260101000300.

export type ImageKind = "product" | "variant";
export type ImageExt = "webp" | "jpg";
export type SourceType = "jpeg" | "png" | "webp";

export const IMAGE_LIMITS = {
  maxSourceBytes: 10 * 1024 * 1024,
  maxSourcePixels: 12_000_000,
  maxSourceSide: 8000,
  outputMaxSide: 640,
  /** Bucket limit is 1 MiB; this is the same number. */
  outputMaxBytes: 1024 * 1024,
} as const;

export type ImageProblem =
  | "NOT_AN_IMAGE"
  | "UNSUPPORTED_TYPE"
  | "TOO_LARGE"
  | "TOO_MANY_PIXELS"
  | "UNREADABLE"
  | "OUTPUT_TOO_LARGE";

const PROBLEM_MESSAGES: Record<ImageProblem, string> = {
  NOT_AN_IMAGE: "Choose a JPEG, PNG or WebP photo.",
  UNSUPPORTED_TYPE: "Choose a JPEG or WebP image.",
  TOO_LARGE: "That photo is too large. Choose one under 10 MB.",
  TOO_MANY_PIXELS: "That photo has too many pixels. Choose a smaller one.",
  UNREADABLE: "This file is not a valid image.",
  OUTPUT_TOO_LARGE:
    "The photo is still too large after resizing. Try another one.",
};
export const imageProblemMessage = (p: ImageProblem) => PROBLEM_MESSAGES[p];

export class ImageProblemError extends Error {
  problem: ImageProblem;
  constructor(problem: ImageProblem) {
    super(problem);
    this.problem = problem;
  }
}

const startsWith = (b: Uint8Array, sig: readonly number[], at = 0) =>
  b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);

/** Real format from the first bytes. File name and declared MIME type are not trusted. */
export function sniffImageType(bytes: Uint8Array): SourceType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return "png";
  // RIFF....WEBP
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  )
    return "webp";
  return null;
}

/** Checks that need only the file's size and first bytes (before any decoding). */
export function checkSourceFile(
  byteLength: number,
  head: Uint8Array,
): ImageProblem | null {
  if (byteLength === 0 || sniffImageType(head) === null) return "NOT_AN_IMAGE";
  if (byteLength > IMAGE_LIMITS.maxSourceBytes) return "TOO_LARGE";
  return null;
}

/** Checks that need the decoded size. */
export function checkSourceSize(
  width: number,
  height: number,
): ImageProblem | null {
  if (!(width > 0 && height > 0)) return "UNREADABLE";
  if (
    Math.max(width, height) > IMAGE_LIMITS.maxSourceSide ||
    width * height > IMAGE_LIMITS.maxSourcePixels
  )
    return "TOO_MANY_PIXELS";
  return null;
}

/** Scale down to fit `max` on the longest side. Never scales up. */
export function fitWithin(
  width: number,
  height: number,
  max: number = IMAGE_LIMITS.outputMaxSide,
) {
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** `toBlob("image/webp")` can silently return PNG; accept only what the bucket accepts. */
export function outputExt(blobType: string): ImageExt | null {
  if (blobType === "image/webp") return "webp";
  if (blobType === "image/jpeg") return "jpg";
  return null;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/**
 * Same shape as the database CHECK: new objects live under their Store (`<store>/products/<id>/<uuid>.webp`);
 * the unprefixed form is legacy, still valid so existing images keep showing.
 */
export const IMAGE_PATH_RE = new RegExp(
  `^(${UUID}/)?(products|variants)/${UUID}/${UUID}\\.(webp|jpg)$`,
);

/** Where a NEW object goes: always under the Store (the Storage policy refuses anything else). */
export function imagePath(
  storeId: string,
  kind: ImageKind,
  ownerId: string,
  imageId: string,
  ext: ImageExt,
): string {
  return `${storeId}/${kind === "product" ? "products" : "variants"}/${ownerId}/${imageId}.${ext}`;
}

/**
 * The single place that decides which image to show: the variant's own, else the product's, else null (placeholder).
 * Variants without their own image all resolve to the same product image.
 */
export function effectiveImagePath(
  variant: { image_path: string | null },
  product: { image_path: string | null },
): string | null {
  return variant.image_path ?? product.image_path ?? null;
}
