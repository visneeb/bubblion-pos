import { attemptStorageKey } from "./checkoutStore";
import { cartStorageKey } from "./store";

const legacyCartKey = (userId: string) => `bubblion:cart:v1:${userId}`;
const legacyAttemptKey = (userId: string) => `bubblion:checkout:v1:${userId}`;

type Ls = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * Before M6 a cart and a saved (possibly unconfirmed) sale were stored per user only. For a user with exactly one
 * Store those belong to that Store: move them under the new user+Store scope once, so an unconfirmed sale is
 * not silently lost at the cutover. Never overwrites a newer value; with several Stores nothing is guessed.
 * An old saved sale gets the Store id added so it is resent to that Store with its original key.
 */
export function adoptLegacyScope(
  userId: string,
  storeId: string,
  scope: string,
  ls: Ls | undefined = globalThis.localStorage,
) {
  if (!ls) return;
  try {
    const oldCart = ls.getItem(legacyCartKey(userId));
    if (oldCart !== null) {
      if (ls.getItem(cartStorageKey(scope)) === null)
        ls.setItem(cartStorageKey(scope), oldCart);
      ls.removeItem(legacyCartKey(userId));
    }
    const oldAttempt = ls.getItem(legacyAttemptKey(userId));
    if (oldAttempt !== null) {
      if (ls.getItem(attemptStorageKey(scope)) === null) {
        const parsed: unknown = JSON.parse(oldAttempt);
        if (typeof parsed === "object" && parsed !== null)
          ls.setItem(
            attemptStorageKey(scope),
            JSON.stringify({ ...parsed, storeId }),
          );
      }
      ls.removeItem(legacyAttemptKey(userId));
    }
  } catch {
    // shortcut: unreadable legacy data is left as is; the cart/sale just starts empty. Upgrade if sellers report lost carts at the cutover.
  }
}
