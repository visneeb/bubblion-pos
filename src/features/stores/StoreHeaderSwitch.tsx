import { Store } from "lucide-react";
import { Select } from "@/shared/ui/Select";
import { SWITCH_BLOCKED_MESSAGE } from "./domain/stores";
import { useStoreSwitcher } from "./switcherContext";

/** Header control: the current store, and a list to swap when the user has several. A sale in progress blocks the swap. */
export function StoreHeaderSwitch() {
  const sw = useStoreSwitcher();
  if (!sw) return null;
  if (sw.stores.length < 2)
    return (
      <span className="flex min-h-11 w-full items-center gap-1.5 truncate text-sm font-semibold sm:inline-flex sm:max-w-48 sm:w-auto">
        <Store className="size-4 shrink-0" aria-hidden /> {sw.active.name}
      </span>
    );
  return (
    <span className="block w-full sm:w-auto" title={sw.blocked ? SWITCH_BLOCKED_MESSAGE : undefined}>
      <Select
        aria-label="Switch store"
        variant="pill"
        className="w-full sm:max-w-48"
        value={sw.active.storeId}
        disabled={sw.blocked}
        onChange={(id) => sw.select(id)}
        options={sw.stores.map((s) => ({
          value: s.store_id,
          label: s.name,
          ...(s.is_active ? {} : { tag: "Archived" }),
        }))}
      />
    </span>
  );
}
