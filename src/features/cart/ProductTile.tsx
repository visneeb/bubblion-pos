import { useState } from "react";
import {
  ProductImage,
  effectiveImagePath,
  formatPriceRange,
  summarizeProduct,
  type CatalogProduct,
} from "@/features/products";
import { formatBaht } from "@/shared/lib/money";
import { cn } from "@/shared/lib/utils";
import { Dialog } from "@/shared/ui/Dialog";
import { StockBadge } from "@/shared/ui/StockBadge";

// `product` carries only sellable (active) variants; the page filters before it gets here.
// Stock left for sale = stock minus what is already in this cart (a cart reserves nothing, it only caps the UI).
export function ProductTile({
  product,
  inCart,
  onAdd,
}: {
  product: CatalogProduct;
  inCart: (variantId: string) => number;
  onAdd: (variantId: string) => void;
}) {
  const [picking, setPicking] = useState(false);
  const summary = summarizeProduct(product.variants);
  const left = (id: string, stock: number) => stock - inCart(id);
  const soldOut = product.variants.every((v) => v.stock <= 0);
  const single =
    product.variants.length === 1 ? product.variants[0] : undefined;
  const disabled = soldOut || (!!single && left(single.id, single.stock) <= 0);

  return (
    <li className="flex flex-col">
      <button
        type="button"
        disabled={disabled}
        onClick={() => (single ? onAdd(single.id) : setPicking(true))}
        className={cn(
          "shadow-ambient flex min-h-11 w-full flex-1 flex-col gap-2 rounded-lg border border-border/40 bg-card p-2 text-left transition-transform active:scale-[0.98] motion-reduce:transition-none",
          disabled && "opacity-60 grayscale",
        )}
      >
        <div className="relative">
          <ProductImage
            path={product.image_path ?? product.variants[0]?.image_path}
            alt={product.image_path ? `${product.name} photo` : ""}
            className="w-full"
          />
          {product.variants.length > 1 && (
            <span className="absolute bottom-1.5 left-1.5 rounded-full bg-card/90 px-2 py-0.5 text-xs font-semibold">
              {product.variants.length} variants
            </span>
          )}
        </div>
        <h2 className="text-sm font-bold leading-tight">{product.name}</h2>
        <div className="mt-auto flex flex-col items-start gap-1">
          <span className="tabular font-bold text-primary">
            {formatPriceRange(summary)}
          </span>
          <StockBadge stock={summary.totalStock} className="whitespace-nowrap" />
        </div>
      </button>
      {!single && (
        <Dialog
          open={picking}
          onClose={() => setPicking(false)}
          title={product.name}
        >
          <ul className="space-y-2">
            {product.variants.map((v) => {
              const remaining = left(v.id, v.stock);
              return (
                <li key={v.id}>
                  <button
                    type="button"
                    disabled={remaining <= 0}
                    onClick={() => {
                      onAdd(v.id);
                      setPicking(false);
                    }}
                    className="flex min-h-14 w-full items-center gap-3 rounded-md border border-border/50 bg-card p-2 text-left hover:bg-accent disabled:opacity-50"
                  >
                    <ProductImage
                      path={effectiveImagePath(v, product)}
                      className="size-10"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{v.name}</span>
                      <span className="block truncate font-mono text-xs text-muted-foreground">
                        {v.sku}
                      </span>
                    </span>
                    <span className="text-right">
                      <span className="tabular block font-bold">
                        {formatBaht(v.price_satang)}
                      </span>
                      <StockBadge stock={remaining} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Dialog>
      )}
    </li>
  );
}
