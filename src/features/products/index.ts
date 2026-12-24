export { StockPage } from "./StockPage";
export { ProductFormPage } from "./ProductFormPage";
// Read-side pieces the POS register reuses (images, catalog query, search/summary helpers).
export { ProductImage } from "./ProductImage";
export { useCatalog } from "./api/useCatalog";
export { effectiveImagePath } from "./domain/image";
// Generic image pipeline the PromptPay QR settings reuse (pick, validate, shrink, save with compare-and-set).
export { usePendingImage } from "./usePendingImage";
export { saveImage, removeImage, type ImageDeps } from "./domain/imageSave";
export { imageProblemMessage } from "./domain/image";
export type { PreparedImage } from "./domain/imageProcessing";
export {
  filterProducts,
  formatPriceRange,
  summarizeProduct,
  type CatalogProduct,
  type CatalogVariant,
} from "./domain/catalog";
