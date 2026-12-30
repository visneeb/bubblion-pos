import { cn } from "@/shared/lib/utils";
import { stockLabel, stockLevel, type StockLevel } from "@/shared/lib/stock";

// Lavender Dream status pills: success/warning containers, solid error for sold out.
const STYLE: Record<StockLevel, string> = {
  in: "bg-success-container text-success-container-foreground",
  low: "bg-warning-container text-warning-container-foreground",
  out: "bg-destructive text-destructive-foreground",
};

export function StockBadge({
  stock,
  level = stockLevel(stock),
  label = stockLabel(stock),
  className,
}: {
  stock: number;
  /** Override when the badge speaks for several variants, not one stock number. */
  level?: StockLevel;
  label?: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "tabular inline-flex items-center rounded-full px-3 py-1 text-xs font-medium",
        STYLE[level],
        className,
      )}
    >
      {label}
    </span>
  );
}
