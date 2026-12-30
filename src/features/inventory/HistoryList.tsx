import { catalogErrorMessage } from "@/shared/lib/catalogError";
import { cn } from "@/shared/lib/utils";
import { EmptyState } from "@/shared/ui/EmptyState";
import { ErrorNotice } from "@/shared/ui/Notice";
import { Skeleton } from "@/shared/ui/Skeleton";
import { useStockMovements, useVariantHeader } from "./api/useStock";
import {
  formatDelta,
  formatWhen,
  HISTORY_LIMIT,
  movementLabel,
} from "./domain/movement";

export function HistoryList({ variantId }: { variantId: string }) {
  const header = useVariantHeader(variantId);
  const movements = useStockMovements(variantId);

  return (
    <div className="space-y-3">
      {header.data && (
        <p className="text-sm text-muted-foreground">
          {header.data.product_name} • {header.data.name} •{" "}
          <span className="font-mono">{header.data.sku}</span>
        </p>
      )}
      {movements.isPending ? (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
        </div>
      ) : movements.isError ? (
        <ErrorNotice
          message={catalogErrorMessage(movements.error)}
          onRetry={() => void movements.refetch()}
        />
      ) : movements.data.length === 0 ? (
        <EmptyState title="No stock movements yet" />
      ) : (
        <>
          <ol className="space-y-2">
            {movements.data.map((m) => (
              <li
                key={m.id}
                className="rounded-md border border-border/40 bg-muted/50 p-3 text-sm"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-semibold">{movementLabel(m.type)}</span>
                  <span
                    className={cn(
                      "tabular text-base font-bold",
                      m.delta < 0 ? "text-destructive" : "text-success",
                    )}
                  >
                    {formatDelta(m.delta)}
                  </span>
                </div>
                <p className="tabular text-muted-foreground">
                  {m.stock_before} → {m.stock_after}
                </p>
                {m.reason && <p>{m.reason}</p>}
                <p className="text-xs text-muted-foreground">
                  {m.performer} • {formatWhen(m.created_at)}
                </p>
              </li>
            ))}
          </ol>
          {movements.data.length >= HISTORY_LIMIT && (
            <p className="text-xs text-muted-foreground">
              Showing the latest {HISTORY_LIMIT} movements.
            </p>
          )}
        </>
      )}
    </div>
  );
}
