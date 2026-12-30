import type { ImageIo } from "./domain/imageProcessing";

// The real decoder/encoder (canvas). Kept apart from domain/ because it needs the browser.
// One instance per picked file: the decoded bitmap lives in the closure and is freed after encoding.
export function createBrowserImageIo(): ImageIo & { release: () => void } {
  let bitmap: ImageBitmap | null = null;
  return {
    async decode(file) {
      bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
      });
      return { width: bitmap.width, height: bitmap.height };
    },
    async encode(w, h, type, quality) {
      if (!bitmap) return null;
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0, w, h);
      return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
    },
    release() {
      bitmap?.close();
      bitmap = null;
    },
  };
}
