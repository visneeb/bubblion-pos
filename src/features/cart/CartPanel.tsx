import { Minus, Plus, Trash2 } from "lucide-react";
import { ProductImage, effectiveImagePath } from "@/features/products";
import { formatBaht } from "@/shared/lib/money";
import { Button } from "@/shared/ui/Button";
import type { LineProblem, ResolvedCart, ResolvedLine } from "./domain/cart";

const PROBLEM_TEXT: Record<LineProblem, (l: ResolvedLine) => string> = {
  missing: () => "No longer available",
  inactive: () => "Not for sale",
  out_of_stock: () => "Sold out",
  insufficient: (l) => `Only ${l.variant?.stock ?? 0} left`,
};

const qtyBtn =
  "grid size-11 place-items-center rounded-full bg-secondary-container text-secondary-container-foreground disabled:opacity-40";

function Line({
  line,
  locked,
  onSetQty,
  onRemove,
}: {
  line: ResolvedLine;
  locked: boolean;
  onSetQty: (id: string, qty: number) => void;
  onRemove: (id: string) => void;
}) {
  const { product, variant, problem } = line;
  const name = product?.name ?? "Unknown item";
  const canAdd = !!variant && !problem && line.qty < variant.stock;
  return (
    <li className="space-y-2 py-3">
      <div className="flex items-start gap-3">
        {product && variant && (
          <ProductImage
            path={effectiveImagePath(variant, product)}
            className="size-12"
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{name}</p>
          <p className="truncate font-mono text-xs text-muted-foreground">
            {variant ? `${variant.name} • ${variant.sku}` : line.variantId}
          </p>
          {problem && (
            <p role="alert" className="text-sm font-medium text-destructive">
              {PROBLEM_TEXT[problem](line)}
            </p>
          )}
        </div>
        <div className="text-right">
          <p className="tabular font-bold">{formatBaht(line.lineTotal)}</p>
          {variant && (
            <p className="tabular text-xs text-muted-foreground">
              {formatBaht(line.unitPrice)} each
            </p>
          )}
        </div>
      </div>
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          className={qtyBtn}
          aria-label={`Decrease ${name}`}
          disabled={locked || line.qty <= 1}
          onClick={() => onSetQty(line.variantId, line.qty - 1)}
        >
          <Minus className="size-4" aria-hidden />
        </button>
        <span className="tabular w-8 text-center font-bold" aria-live="polite">
          {line.qty}
        </span>
        <button
          type="button"
          className={qtyBtn}
          aria-label={`Increase ${name}`}
          disabled={locked || !canAdd}
          onClick={() => onSetQty(line.variantId, line.qty + 1)}
        >
          <Plus className="size-4" aria-hidden />
        </button>
        <button
          type="button"
          className="grid size-11 place-items-center rounded-full text-muted-foreground hover:bg-accent"
          aria-label={`Remove ${name}`}
          disabled={locked}
          onClick={() => onRemove(line.variantId)}
        >
          <Trash2 className="size-4" aria-hidden />
        </button>
      </div>
    </li>
  );
}

// Presentational: the page owns the store. Shown in a side panel (md+) and in a dialog on phones.
export function CartPanel({
  cart,
  onSetQty,
  onRemove,
  onClear,
  locked = false,
  onCharge,
  onResolve,
  chargeBlocked,
}: {
  cart: ResolvedCart;
  onSetQty: (id: string, qty: number) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
  /** A sale is in flight or unconfirmed: the cart cannot change. */
  locked?: boolean;
  onCharge?: () => void;
  /** Opens the unconfirmed sale. */
  onResolve?: () => void;
  /** Why charging is unavailable right now (shown, button disabled). */
  chargeBlocked?: string;
}) {
  if (cart.lines.length === 0)
    return (
      <p className="py-8 text-center text-sm text-muted-foreground">
        The cart is empty. Tap a product to add it.
      </p>
    );
  const unavailable = cart.lines.filter((l) => l.problem);
  return (
    <div className="space-y-3">
      {locked && (
        <div
          role="alert"
          className="space-y-2 rounded-md bg-warning-container p-3 text-sm font-medium text-warning-container-foreground"
        >
          <p>A sale is waiting to be confirmed, so the cart is locked.</p>
          {onResolve && (
            <Button variant="secondary" onClick={onResolve}>
              Check sale
            </Button>
          )}
        </div>
      )}
      {!locked && unavailable.length > 0 && (
        <div
          role="alert"
          className="space-y-2 rounded-md bg-warning-container p-3 text-sm font-medium text-warning-container-foreground"
        >
          <p>
            {unavailable.length === 1
              ? "1 item can't be sold as it is."
              : `${unavailable.length} items can't be sold as they are.`}{" "}
            Fix the quantity or remove it.
          </p>
          <Button
            variant="secondary"
            onClick={() =>
              unavailable.forEach(
                (l) => l.problem !== "insufficient" && onRemove(l.variantId),
              )
            }
          >
            Remove unavailable
          </Button>
        </div>
      )}
      <ul className="divide-y divide-border/40">
        {cart.lines.map((l) => (
          <Line
            key={l.variantId}
            line={l}
            locked={locked}
            onSetQty={onSetQty}
            onRemove={onRemove}
          />
        ))}
      </ul>
      <div className="flex items-center justify-between border-t border-border/40 pt-3">
        <span className="font-semibold">
          Total ({cart.itemCount} {cart.itemCount === 1 ? "item" : "items"})
        </span>
        <span className="tabular text-2xl font-bold text-primary">
          {formatBaht(cart.total)}
        </span>
      </div>
      {onCharge && !locked && (
        <>
          <Button
            onClick={onCharge}
            disabled={!!chargeBlocked}
            className="w-full"
          >
            Checkout
          </Button>
          {chargeBlocked && (
            <p
              role="status"
              className="text-sm font-medium text-muted-foreground"
            >
              {chargeBlocked}
            </p>
          )}
        </>
      )}
      <Button
        variant="secondary"
        onClick={onClear}
        disabled={locked}
        className="w-full"
      >
        Clear cart
      </Button>
    </div>
  );
}
