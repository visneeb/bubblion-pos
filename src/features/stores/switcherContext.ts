import { createContext, useContext } from "react";
import type { ActiveStore } from "@/shared/lib/activeStore";
import type { MyStore } from "./domain/stores";

export type Switcher = {
  stores: readonly MyStore[];
  active: ActiveStore;
  /** Switches Store. False (nothing changes) while a sale is in progress or for a Store that is not the user's. */
  select: (storeId: string) => boolean;
  blocked: boolean;
};
export const SwitcherContext = createContext<Switcher | null>(null);
/** Null outside the gate. */
export const useStoreSwitcher = () => useContext(SwitcherContext);
