import { create } from "zustand";
import {
  addLine,
  parseStoredLines,
  removeLine,
  setQty,
  type CartLine,
} from "./domain/cart";

// One cart per authenticated user id, persisted under its own key. The store is bound to exactly one
// owner at a time; binding another user (or none) swaps the in-memory lines synchronously, and
// mutations without an owner are ignored. No timers or async here, so rapid account switching cannot
// write one user's lines under another user's key.
const storageKey = (uid: string) => `bubblion:cart:v1:${uid}`;

function load(uid: string): CartLine[] {
  try {
    return parseStoredLines(
      globalThis.localStorage?.getItem(storageKey(uid)) ?? null,
    );
  } catch {
    return [];
  }
}
function save(uid: string, lines: CartLine[]) {
  try {
    if (lines.length === 0)
      globalThis.localStorage?.removeItem(storageKey(uid));
    else
      globalThis.localStorage?.setItem(storageKey(uid), JSON.stringify(lines));
  } catch {
    // shortcut: storage full/blocked means the cart lives in memory only, upgrade if sellers report lost carts
  }
}

// Idempotency key for the (Phase 2) checkout call: new on every cart change, so a changed cart can
// never replay an old order. Phase 2 will persist it next to the lines.
const newKey = () => crypto.randomUUID();

type CartState = {
  ownerId: string | null;
  lines: CartLine[];
  checkoutKey: string;
  bind: (uid: string | null) => void;
  add: (variantId: string, qty?: number) => void;
  setQty: (variantId: string, qty: number) => void;
  remove: (variantId: string) => void;
  clear: () => void;
};

export const useCartStore = create<CartState>()((set, get) => {
  const commit = (next: (lines: CartLine[]) => CartLine[]) => {
    const { ownerId, lines } = get();
    if (!ownerId) return;
    const updated = next(lines);
    save(ownerId, updated);
    set({ lines: updated, checkoutKey: newKey() });
  };
  return {
    ownerId: null,
    lines: [],
    checkoutKey: newKey(),
    bind: (uid) => {
      if (get().ownerId === uid) return;
      set({ ownerId: uid, lines: uid ? load(uid) : [], checkoutKey: newKey() });
    },
    add: (variantId, qty = 1) => commit((l) => addLine(l, variantId, qty)),
    setQty: (variantId, qty) => commit((l) => setQty(l, variantId, qty)),
    remove: (variantId) => commit((l) => removeLine(l, variantId)),
    clear: () => commit(() => []),
  };
});

/** The signed-in user's lines. Empty unless the store is bound to this exact user. */
export function useCart(uid: string) {
  const s = useCartStore();
  const mine = s.ownerId === uid;
  return { ...s, lines: mine ? s.lines : [] };
}
