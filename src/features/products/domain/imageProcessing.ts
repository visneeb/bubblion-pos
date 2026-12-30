import {
  IMAGE_LIMITS,
  ImageProblemError,
  checkSourceFile,
  checkSourceSize,
  fitWithin,
  outputExt,
  sniffImageType,
  type ImageExt,
  type SourceType,
} from "./image";

// Browser work is injected so the sequence (checks, resize, encode, fallback, size cap) is testable without a canvas.
export type ImageIo = {
  /** Decode the file; throw if it is not a valid image. */
  decode: (file: Blob) => Promise<{ width: number; height: number }>;
  /** Draw the decoded image at the given size and encode it. May return a type other than the one asked for. */
  encode: (
    w: number,
    h: number,
    type: "image/webp" | "image/jpeg",
    quality: number,
  ) => Promise<Blob | null>;
};

export type PreparedImage = {
  blob: Blob;
  ext: ImageExt;
  width: number;
  height: number;
};

const WEBP_QUALITY = 0.8;
const JPEG_QUALITY = 0.85;
const RETRY_QUALITY = 0.6;

/** Validate, downscale to 640 px and re-encode. Local only: nothing is sent anywhere. */
export async function prepareImage(
  file: Blob,
  io: ImageIo,
  /** Restrict the source format (e.g. the PromptPay QR takes JPEG and WebP only). Default: anything sniffable. */
  allowed?: readonly SourceType[],
): Promise<PreparedImage> {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const early = checkSourceFile(file.size, head);
  const type = sniffImageType(head);
  // With a format list, "not one of these" is the useful message, whether it is a PNG or not an image at all.
  if (allowed && (!type || !allowed.includes(type)))
    throw new ImageProblemError("UNSUPPORTED_TYPE");
  if (early) throw new ImageProblemError(early);

  let source: { width: number; height: number };
  try {
    source = await io.decode(file);
  } catch {
    throw new ImageProblemError("UNREADABLE");
  }
  const tooBig = checkSourceSize(source.width, source.height);
  if (tooBig) throw new ImageProblemError(tooBig);

  const { width, height } = fitWithin(source.width, source.height);
  let blob = await io.encode(width, height, "image/webp", WEBP_QUALITY);
  let ext = blob ? outputExt(blob.type) : null;
  if (!blob || !ext) {
    blob = await io.encode(width, height, "image/jpeg", JPEG_QUALITY);
    ext = blob ? outputExt(blob.type) : null;
  }
  if (!blob || !ext) throw new ImageProblemError("UNREADABLE");

  if (blob.size > IMAGE_LIMITS.outputMaxBytes) {
    const retry = await io.encode(
      width,
      height,
      ext === "webp" ? "image/webp" : "image/jpeg",
      RETRY_QUALITY,
    );
    if (
      !retry ||
      retry.size > IMAGE_LIMITS.outputMaxBytes ||
      !outputExt(retry.type)
    )
      throw new ImageProblemError("OUTPUT_TOO_LARGE");
    blob = retry;
  }
  return { blob, ext, width, height };
}
