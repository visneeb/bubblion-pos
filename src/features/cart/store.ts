import { create } from "zustand";
import {
  addLine,
  parseStoredLines,
  removeLine,
  setQty,
  type CartLine,
} from "./domain/cart";

// One cart per authenticated user AND Store (the "scope", see storeScope), persisted under its own key. The
// store is bound to exactly one scope at a time; binding another user (or none) swaps the in-memory lines synchronously, and
// mutations without an owner are ignored. No timers or async here, so rapid account switching cannot
// write one user's lines under another user's key.
export const cartStorageKey = (scope: string) => `bubblion:cart:v1:${scope}`;
const storageKey = cartStorageKey;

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

type CartState = {
  ownerId: string | null;
  lines: CartLine[];
  /** Frozen by the checkout store while a sale is in flight or unconfirmed: edits are ignored. */
  locked: boolean;
  setLocked: (locked: boolean) => void;
  bind: (uid: string | null) => void;
  add: (variantId: string, qty?: number) => void;
  setQty: (variantId: string, qty: number) => void;
  remove: (variantId: string) => void;
  clear: () => void;
};

export const useCartStore = create<CartState>()((set, get) => {
  const commit = (next: (lines: CartLine[]) => CartLine[]) => {
    const { ownerId, lines, locked } = get();
    if (!ownerId || locked) return;
    const updated = next(lines);
    save(ownerId, updated);
    set({ lines: updated });
  };
  return {
    ownerId: null,
    lines: [],
    locked: false,
    setLocked: (locked) => set({ locked }),
    bind: (uid) => {
      if (get().ownerId === uid) return;
      set({ ownerId: uid, lines: uid ? load(uid) : [], locked: false });
    },
    add: (variantId, qty = 1) => commit((l) => addLine(l, variantId, qty)),
    setQty: (variantId, qty) => commit((l) => setQty(l, variantId, qty)),
    remove: (variantId) => commit((l) => removeLine(l, variantId)),
    clear: () => commit(() => []),
  };
});

/** The lines of one user in one Store. Empty unless the store is bound to this exact scope. */
export function useCart(scope: string) {
  const s = useCartStore();
  const mine = s.ownerId === scope;
  return { ...s, lines: mine ? s.lines : [], locked: mine && s.locked };
}
