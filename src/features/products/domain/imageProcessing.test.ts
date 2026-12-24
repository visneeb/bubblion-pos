import { describe, expect, it, vi } from "vitest";
import { ImageProblemError } from "./image";
import { prepareImage, type ImageIo } from "./imageProcessing";

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0,
]);
const file = (head: Uint8Array = PNG, size = 2000) => {
  const b = new Uint8Array(size);
  b.set(head);
  return new Blob([b], { type: "image/png" });
};
const blobOf = (type: string, size = 50_000) =>
  new Blob([new Uint8Array(size)], { type });

function io(
  over: Partial<ImageIo> = {},
): ImageIo & {
  decode: ReturnType<typeof vi.fn>;
  encode: ReturnType<typeof vi.fn>;
} {
  return {
    decode: vi.fn(async () => ({ width: 4000, height: 3000 })),
    encode: vi.fn(async (_w, _h, type) => blobOf(type)),
    ...over,
  } as never;
}
const problem = async (p: Promise<unknown>) =>
  ((await p.catch((e: unknown) => e)) as ImageProblemError).problem;

describe("prepareImage", () => {
  it("downscales to 640 px and encodes WebP", async () => {
    const i = io();
    const out = await prepareImage(file(), i);
    expect(out).toMatchObject({ ext: "webp", width: 640, height: 480 });
    expect(i.encode).toHaveBeenCalledWith(640, 480, "image/webp", 0.8);
  });
  it("falls back to JPEG when the browser returns another type for WebP", async () => {
    const i = io({
      encode: vi.fn(async (_w, _h, type) =>
        type === "image/webp" ? blobOf("image/png") : blobOf("image/jpeg"),
      ),
    });
    expect((await prepareImage(file(), i)).ext).toBe("jpg");
  });
  it("fails when no usable output type can be produced", async () => {
    const i = io({ encode: vi.fn(async () => blobOf("image/png")) });
    expect(await problem(prepareImage(file(), i))).toBe("UNREADABLE");
  });
  it("rejects a spoofed file (text called .jpg) before decoding anything", async () => {
    const i = io();
    const fake = new Blob(["not an image at all"], { type: "image/jpeg" });
    expect(await problem(prepareImage(fake, i))).toBe("NOT_AN_IMAGE");
    expect(i.decode).not.toHaveBeenCalled();
  });
  it("rejects a GIF", async () => {
    const gif = file(new TextEncoder().encode("GIF89a......"));
    expect(await problem(prepareImage(gif, io()))).toBe("NOT_AN_IMAGE");
  });
  it("reports a corrupt image as unreadable", async () => {
    const i = io({
      decode: vi.fn(async () => {
        throw new Error("bad");
      }),
    });
    expect(await problem(prepareImage(file(), i))).toBe("UNREADABLE");
  });
  it("rejects too many pixels", async () => {
    const i = io({
      decode: vi.fn(async () => ({ width: 9000, height: 9000 })),
    });
    expect(await problem(prepareImage(file(), i))).toBe("TOO_MANY_PIXELS");
    expect(i.encode).not.toHaveBeenCalled();
  });
  it("retries once at lower quality when the output is over 1 MiB", async () => {
    let calls = 0;
    const i = io({
      encode: vi.fn(async (_w, _h, type) =>
        blobOf(type, ++calls === 1 ? 1024 * 1024 + 1 : 100_000),
      ),
    });
    const out = await prepareImage(file(), i);
    expect(out.blob.size).toBe(100_000);
    expect(i.encode).toHaveBeenLastCalledWith(640, 480, "image/webp", 0.6);
  });
  it("fails when the retry is still over 1 MiB", async () => {
    const i = io({
      encode: vi.fn(async (_w, _h, type) => blobOf(type, 1024 * 1024 + 1)),
    });
    expect(await problem(prepareImage(file(), i))).toBe("OUTPUT_TOO_LARGE");
  });
});

describe("prepareImage with an allowed-format list (PromptPay QR: JPEG and WebP only)", () => {
  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  const WEBP = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
  ]);
  const allowed = ["jpeg", "webp"] as const;
  it("rejects a PNG before decoding anything", async () => {
    const i = io();
    expect(await problem(prepareImage(file(PNG), i, allowed))).toBe(
      "UNSUPPORTED_TYPE",
    );
    expect(i.decode).not.toHaveBeenCalled();
  });
  it("accepts JPEG and WebP sources", async () => {
    expect((await prepareImage(file(JPEG), io(), allowed)).ext).toBe("webp");
    expect((await prepareImage(file(WEBP), io(), allowed)).ext).toBe("webp");
  });
  it("a non-image gets the same format message", async () => {
    expect(await problem(prepareImage(new Blob(["text"]), io(), allowed))).toBe(
      "UNSUPPORTED_TYPE",
    );
  });
  it("keeps the 1 MiB output cap (too large even at lower quality)", async () => {
    const big = io({
      encode: vi.fn(async (_w, _h, type) => blobOf(type, 1024 * 1024 + 1)),
    });
    expect(await problem(prepareImage(file(JPEG), big, allowed))).toBe(
      "OUTPUT_TOO_LARGE",
    );
  });
});
