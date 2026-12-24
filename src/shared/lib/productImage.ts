export const PRODUCT_IMAGES_BUCKET = "product-images";

/** Public URL for a stored relative path. Pure string building (the bucket is public read). */
export function buildProductImageUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/storage/v1/object/public/${PRODUCT_IMAGES_BUCKET}/${path}`;
}
