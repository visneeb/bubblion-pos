import { z } from "zod";
import type { ActiveStore } from "@/shared/lib/activeStore";

// my_stores() returns only ACTIVE memberships of an ACTIVE profile (migration 604), so an empty list
// means "no access" whatever the reason. The client never decides membership; it only reads this list.
export const myStoreSchema = z.object({
  store_id: z.string(),
  name: z.string(),
  role: z.enum(["owner", "seller"]),
  is_active: z.boolean(),
});
export type MyStore = z.infer<typeof myStoreSchema>;

export const parseMyStores = (data: unknown): MyStore[] =>
  z.array(myStoreSchema).parse(data);

/**
 * The remembered Store (localStorage, untrusted) counts only if it is in the user's own list. With no valid
 * choice a single Store is used; several Stores need an explicit pick (null).
 */
export function resolveActiveStore(
  stores: readonly MyStore[],
  preferredId: string | null,
): MyStore | null {
  const preferred = stores.find((s) => s.store_id === preferredId);
  if (preferred) return preferred;
  return stores.length === 1 ? (stores[0] ?? null) : null;
}

export const toActiveStore = (s: MyStore, storeCount: number): ActiveStore => ({
  storeId: s.store_id,
  name: s.name,
  role: s.role,
  storeCount,
  archived: !s.is_active,
});

export type SwitchDecision = "blocked" | "unknown_store" | "same" | "switch";

/** Whether a switch may happen. A sale in progress wins over everything: no silent Store change. */
export function decideSwitch(
  stores: readonly MyStore[],
  currentId: string | null,
  targetId: string,
  blocked: boolean,
): SwitchDecision {
  if (blocked) return "blocked";
  if (!stores.some((s) => s.store_id === targetId)) return "unknown_store";
  return targetId === currentId ? "same" : "switch";
}

/**
 * What the gate shows. While a sale is unresolved the Store being shown is HELD: if my_stores() stops listing it
 * (membership revoked, refreshed on focus) the UI keeps that Store, flagged as revoked, instead of silently moving the
 * seller to another Store mid-sale. Only the database decides what the revoked member may still do (every RPC re-checks
 * membership, so their writes are refused); this only keeps the screen and the saved attempt where they are.
 */
export function holdDuringSale(
  stores: readonly MyStore[],
  resolved: MyStore | null,
  shown: MyStore | null,
  blocked: boolean,
): { store: MyStore | null; revoked: boolean } {
  if (blocked && shown) {
    const still = stores.find((s) => s.store_id === shown.store_id);
    return still
      ? { store: still, revoked: false }
      : { store: shown, revoked: true };
  }
  return { store: resolved, revoked: false };
}

/** A Store change is refused while a sale is being sent, unconfirmed, or waiting for the customer's QR payment. */
export const SWITCH_BLOCKED_MESSAGE =
  "Finish or cancel the current sale before switching stores.";

/** Shapes the input only; the database re-checks (trim, 1..80, STORE_LIMIT). */
export function parseStoreName(
  input: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const v = input.trim();
  if (!v) return { ok: false, error: "Enter a store name" };
  if (v.length > 80) return { ok: false, error: "Keep it under 80 characters" };
  return { ok: true, value: v };
}
