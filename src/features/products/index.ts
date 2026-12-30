export { StockPage } from "./StockPage";
export { ProductFormPage } from "./ProductFormPage";
// Read-side pieces the POS register reuses (images, catalog query, search/summary helpers).
export { ProductImage } from "./ProductImage";
export { useCatalog } from "./api/useCatalog";
export { effectiveImagePath } from "./domain/image";
export {
  filterProducts,
  formatPriceRange,
  summarizeProduct,
  type CatalogProduct,
  type CatalogVariant,
} from "./domain/catalog";
