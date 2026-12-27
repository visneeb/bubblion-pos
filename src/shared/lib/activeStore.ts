import { createContext, useContext } from "react";

export type StoreRole = "owner" | "seller";

/** The Store the signed-in user works in right now, as validated against my_stores(). */
export type ActiveStore = {
  storeId: string;
  name: string;
  role: StoreRole;
  /** How many Stores the user can use (1: a pre-M6 cart/sale on this device belongs to this Store). */
  storeCount: number;
  /** stores.is_active = false: read-only history. The database refuses every write (STORE_ARCHIVED); this only shows why. */
  archived: boolean;
};

const ActiveStoreContext = createContext<ActiveStore | null>(null);
export const ActiveStoreProvider = ActiveStoreContext.Provider;

/** Only usable below the Store gate: nothing renders there without a validated Store. */
export function useActiveStore(): ActiveStore {
  const store = useContext(ActiveStoreContext);
  if (!store) throw new Error("useActiveStore outside the Store gate");
  return store;
}

/** One cart / checkout lifecycle per user AND Store. UUIDs contain no ":", so the two parts split cleanly. */
export const storeScope = (userId: string, storeId: string) =>
  `${userId}:${storeId}`;

export function parseScope(
  scope: string,
): { userId: string; storeId: string } | null {
  const [userId, storeId, ...rest] = scope.split(":");
  return userId && storeId && rest.length === 0 ? { userId, storeId } : null;
}
