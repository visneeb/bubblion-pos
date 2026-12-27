import { Search, ShoppingCart } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import {
  filterProducts,
  useCatalog,
  type CatalogProduct,
} from "@/features/products";
import { useOnline } from "@/shared/hooks/useOnline";
import { storeScope, useActiveStore } from "@/shared/lib/activeStore";
import { catalogErrorMessage } from "@/shared/lib/catalogError";
import { formatBaht } from "@/shared/lib/money";
import { cn } from "@/shared/lib/utils";
import { Dialog } from "@/shared/ui/Dialog";
import { EmptyState } from "@/shared/ui/EmptyState";
import { Input } from "@/shared/ui/Input";
import { ErrorNotice, OfflineNotice } from "@/shared/ui/Notice";
import { Skeleton } from "@/shared/ui/Skeleton";
import { CartPanel } from "./CartPanel";
import { CheckoutDialog } from "./CheckoutDialog";
import { resolveCart } from "./domain/cart";
import { ProductTile } from "./ProductTile";
import { useCart } from "./store";

// Only active products with at least one active variant are sellable.
function sellable(products: CatalogProduct[]): CatalogProduct[] {
  return products
    .filter((p) => p.is_active)
    .map((p) => ({ ...p, variants: p.variants.filter((v) => v.is_active) }))
    .filter((p) => p.variants.length > 0);
}

// Browsing and the local cart work offline; nothing can be sold until the connection is back.
const OFFLINE_SELL =
  "Offline. You can still browse and edit the cart, but you can’t check out until the connection is back.";

const chip =
  "min-h-11 shrink-0 rounded-full border px-4 text-sm font-semibold transition-colors motion-reduce:transition-none";

export function RegisterPage({ userId }: { userId: string }) {
  const catalog = useCatalog();
  const { storeId } = useActiveStore();
  const cart = useCart(storeScope(userId, storeId));
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [sheetOpen, setSheetOpen] = useState(false);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const online = useOnline();
  const openCheckout = useCallback(() => setCheckoutOpen(true), []);
  const closeCheckout = useCallback(() => setCheckoutOpen(false), []);

  const all = catalog.data;
  const forSale = useMemo(() => sellable(all ?? []), [all]);
  const categories = useMemo(() => {
    const seen = new Map<string, string>();
    for (const p of forSale)
      if (p.category?.is_active) seen.set(p.category.id, p.category.name);
    return [...seen];
  }, [forSale]);
  const shown = filterProducts(forSale, { query, categoryId, status: "all" });

  const resolved = resolveCart(cart.lines, all ?? []);
  const qtyOf = (id: string) =>
    cart.lines.find((l) => l.variantId === id)?.qty ?? 0;
  const panel = (
    <CartPanel
      cart={resolved}
      onSetQty={cart.setQty}
      onRemove={cart.remove}
      onClear={cart.clear}
      locked={cart.locked}
      onCharge={() => {
        setSheetOpen(false);
        setCheckoutOpen(true);
      }}
      onResolve={() => {
        setSheetOpen(false);
        setCheckoutOpen(true);
      }}
      chargeBlocked={online ? undefined : "Offline. Reconnect to check out."}
    />
  );

  return (
    <div className="space-y-4 pb-24 md:pb-0">
      <h1 className="text-2xl font-bold">Sell</h1>
      <OfflineNotice message={OFFLINE_SELL} />
      <div className="grid gap-4 md:grid-cols-[1fr_19rem] md:items-start">
        <div className="min-w-0 space-y-4">
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              aria-label="Search products or SKU"
              placeholder="Search name or SKU"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="pl-12"
            />
          </div>
          {categories.length > 0 && (
            <div
              role="group"
              aria-label="Category"
              className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1"
            >
              {[["", "All"] as const, ...categories].map(([id, name]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={categoryId === id}
                  onClick={() => setCategoryId(id)}
                  className={cn(
                    chip,
                    categoryId === id
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border/50 bg-card hover:bg-accent",
                  )}
                >
                  {name}
                </button>
              ))}
            </div>
          )}

          {catalog.isPending ? (
            <div
              className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4"
              aria-busy="true"
            >
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-52" />
              ))}
            </div>
          ) : catalog.isError ? (
            <ErrorNotice
              message={catalogErrorMessage(catalog.error)}
              onRetry={() => void catalog.refetch()}
            />
          ) : forSale.length === 0 ? (
            <EmptyState
              title="Nothing to sell yet"
              body="Add an active product with stock on the Stock tab."
            />
          ) : shown.length === 0 ? (
            <EmptyState
              title="No products match"
              body="Try a different search or category."
            />
          ) : (
            <ul className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-4">
              {shown.map((p) => (
                <ProductTile
                  key={p.id}
                  product={p}
                  inCart={qtyOf}
                  onAdd={(id) => cart.add(id)}
                />
              ))}
            </ul>
          )}
        </div>

        <aside
          aria-label="Current order"
          className="shadow-ambient hidden space-y-3 rounded-lg border border-border/40 bg-card p-4 md:sticky md:top-4 md:block"
        >
          <h2 className="text-lg font-bold">Current order</h2>
          {catalog.isPending && cart.lines.length > 0 ? (
            <Skeleton className="h-24" />
          ) : (
            panel
          )}
        </aside>
      </div>

      {/* Phones: sticky summary above the bottom tabs opens the cart as a dialog. */}
      <button
        type="button"
        onClick={() => setSheetOpen(true)}
        className="shadow-ambient fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-10 flex min-h-12 items-center justify-between gap-3 rounded-full bg-primary px-5 text-primary-foreground md:hidden"
      >
        <span className="flex items-center gap-2 font-semibold">
          <ShoppingCart className="size-5" aria-hidden /> View cart (
          {resolved.itemCount})
        </span>
        <span className="tabular text-lg font-bold">
          {formatBaht(resolved.total)}
        </span>
      </button>
      <CheckoutDialog
        userId={userId}
        open={checkoutOpen}
        onOpen={openCheckout}
        onClose={closeCheckout}
      />
      <Dialog
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title="Current order"
        className="md:hidden"
      >
        {panel}
      </Dialog>
    </div>
  );
}
