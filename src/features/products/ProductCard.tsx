import { useRef } from "react";
import { History, Pencil, SlidersHorizontal } from "lucide-react";
import { useInventoryActions } from "@/features/inventory";
import { useEnter } from "@/shared/hooks/useEnter";
import { formatBaht } from "@/shared/lib/money";
import { Button } from "@/shared/ui/Button";
import { LinkButton } from "@/shared/ui/LinkButton";
import { StockBadge } from "@/shared/ui/StockBadge";
import { effectiveImagePath } from "./domain/image";
import { ProductImage } from "./ProductImage";
import {
  formatPriceRange,
  summarizeProduct,
  variantStockAlerts,
  type CatalogProduct,
} from "./domain/catalog";

function Tag({ children }: { children: string }) {
  return (
    <span className="rounded-full bg-muted px-3 py-0.5 text-xs font-semibold text-muted-foreground">
      {children}
    </span>
  );
}

// Headline numbers use active variants only; the rows below list every variant, inactive ones tagged.
// Phones: Edit is an icon beside the title; each variant is name + badge, then two equal buttons.
export function ProductCard({ product }: { product: CatalogProduct }) {
  const { openAdjust, openHistory } = useInventoryActions();
  const summary = summarizeProduct(product.variants);
  const alerts = variantStockAlerts(product.variants);
  const card = useRef<HTMLLIElement>(null);
  useEnter(card);
  return (
    <li
      ref={card}
      className="shadow-ambient space-y-3 rounded-lg border border-border/40 bg-card p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <ProductImage
          path={product.image_path}
          alt={product.image_path ? `${product.name} photo` : ""}
          className="size-14 sm:size-16"
        />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="text-lg font-bold">{product.name}</h2>
            {!product.is_active && <Tag>Inactive</Tag>}
            {alerts.out > 0 && (
              <StockBadge
                stock={0}
                label={`${alerts.out} ${alerts.out === 1 ? "variant" : "variants"} out`}
              />
            )}
            {alerts.low > 0 && (
              <StockBadge
                stock={1}
                level="low"
                label={`${alerts.low} ${alerts.low === 1 ? "variant" : "variants"} low`}
              />
            )}
            {summary.activeVariantCount > 0 && alerts.out + alerts.low === 0 && (
              <StockBadge stock={summary.totalStock} />
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {product.category ? product.category.name : "No category"} •{" "}
            {product.variants.length}{" "}
            {product.variants.length === 1 ? "variant" : "variants"} • Total
            stock <span className="tabular">{summary.totalStock}</span> •{" "}
            <span className="tabular">{formatPriceRange(summary)}</span>
          </p>
        </div>
        <LinkButton
          to={`/stock/${product.id}`}
          variant="secondary"
          aria-label={`Edit ${product.name}`}
          className="shrink-0 max-sm:size-11 max-sm:px-0"
        >
          <Pencil className="size-4" aria-hidden />
          <span className="max-sm:hidden">Edit</span>
        </LinkButton>
      </div>
      <ul className="divide-y divide-border/40">
        {product.variants.map((v) => (
          <li
            key={v.id}
            className="space-y-3 py-3 sm:flex sm:items-center sm:justify-between sm:gap-3 sm:space-y-0"
          >
            <div className="flex min-w-0 items-start justify-between gap-3">
              <ProductImage
                path={effectiveImagePath(v, product)}
                alt={
                  effectiveImagePath(v, product)
                    ? `${product.name} ${v.name} photo`
                    : ""
                }
                className="size-12"
              />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  {v.name} {!v.is_active && <Tag>Inactive</Tag>}
                </p>
                <p className="font-mono text-sm text-muted-foreground">
                  {v.sku} •{" "}
                  <span className="tabular">{formatBaht(v.price_satang)}</span>
                </p>
              </div>
              <StockBadge stock={v.stock} className="shrink-0 sm:hidden" />
            </div>
            <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
              <StockBadge stock={v.stock} className="max-sm:hidden" />
              <Button
                variant="secondary"
                onClick={() => openAdjust(v.id)}
                aria-label={`Adjust stock for ${product.name} ${v.name}`}
                className="px-4"
              >
                <SlidersHorizontal className="size-4" aria-hidden /> Adjust
              </Button>
              <Button
                variant="secondary"
                onClick={() => openHistory(v.id)}
                aria-label={`Stock history for ${product.name} ${v.name}`}
                className="px-4"
              >
                <History className="size-4" aria-hidden /> History
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </li>
  );
}
