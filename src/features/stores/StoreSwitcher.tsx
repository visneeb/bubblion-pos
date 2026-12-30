import { Check, Plus } from "lucide-react";
import { Link } from "react-router";
import { cn } from "@/shared/lib/utils";
import { menuItem } from "@/shared/ui/menuStyles";
import { SWITCH_BLOCKED_MESSAGE } from "./domain/stores";
import { useStoreSwitcher } from "./switcherContext";

/** Account-menu section: the current Store, and the others when the user has more than one. */
export function StoreSwitcher({ onDone }: { onDone?: () => void }) {
  const sw = useStoreSwitcher();
  if (!sw) return null;
  return (
    <div role="group" aria-label="Store" className="px-1 pb-1">
      <p className="px-2 pt-1 text-xs font-semibold text-muted-foreground">
        Store
      </p>
      {sw.stores.length === 1 ? (
        <p className="truncate px-2 py-1 font-semibold">{sw.active.name}</p>
      ) : (
        sw.stores.map((s) => (
          <button
            key={s.store_id}
            type="button"
            role="menuitemradio"
            aria-checked={s.store_id === sw.active.storeId}
            disabled={sw.blocked && s.store_id !== sw.active.storeId}
            onClick={() => {
              if (sw.select(s.store_id)) onDone?.();
            }}
            className={cn(menuItem, "justify-start font-medium")}
          >
            <span className="truncate">{s.name}</span>
            {s.store_id === sw.active.storeId && (
              <Check className="size-4" aria-hidden />
            )}
          </button>
        ))
      )}
      <Link to="/stores/new" role="menuitem" onClick={onDone} className={cn(menuItem, "justify-start font-medium")}>
        <Plus className="size-4" aria-hidden /> Create store
      </Link>
      {sw.blocked && sw.stores.length > 1 && (
        <p role="note" className="px-2 text-xs text-muted-foreground">
          {SWITCH_BLOCKED_MESSAGE}
        </p>
      )}
    </div>
  );
}
