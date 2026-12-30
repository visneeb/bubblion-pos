import { create } from "zustand";
import { parseScope } from "@/shared/lib/activeStore";
import { discardAttempt, findOrderByKey, submitCheckout } from "./api/checkout";
import {
  closesRegistration,
  parseStoredAttempt,
  type Attempt,
} from "./domain/checkout";
import {
  cartFrozen,
  initialPhase,
  storeSwitchBlocked,
  transition,
  type Event,
  type Phase,
} from "./domain/checkoutMachine";
import { useCartStore } from "./store";

// Checkout lifecycle for the signed-in seller in one Store. Bound to one scope (user + Store) at a time, like the
// cart: binding another scope (or none) swaps the phase synchronously, and a server answer that arrives after the
// owner changed is dropped. Dropping is safe because the attempt is saved BEFORE it is sent and
// removed only once its outcome is known, so the next bind of that user restores it as "unconfirmed"
// and a same-key retry returns the real order.
export const attemptStorageKey = (scope: string) =>
  `bubblion:checkout:v1:${scope}`;
const attemptKey = attemptStorageKey;

function loadAttempt(uid: string): Attempt | null {
  const storeId = parseScope(uid)?.storeId;
  if (!storeId) return null;
  try {
    return parseStoredAttempt(
      globalThis.localStorage?.getItem(attemptKey(uid)) ?? null,
      storeId,
    );
  } catch {
    return null;
  }
}
/** Write-ahead save. True only if the exact bytes read back: a throwing, absent or silently dropping store all fail. */
function saveAttempt(uid: string, a: Attempt): boolean {
  try {
    const ls = globalThis.localStorage;
    if (!ls) return false;
    const raw = JSON.stringify(a);
    ls.setItem(attemptKey(uid), raw);
    return ls.getItem(attemptKey(uid)) === raw;
  } catch {
    return false;
  }
}
function clearAttempt(uid: string) {
  try {
    globalThis.localStorage?.removeItem(attemptKey(uid));
  } catch {
    // shortcut: a stale saved attempt after a finished sale restores as "unconfirmed"; a retry just shows the real order. Upgrade if sellers see it.
  }
}

type CheckoutState = {
  ownerId: string | null;
  phase: Phase;
  /** The last submit was NOT sent: the attempt could not be saved on this device. */
  storageError: boolean;
  bind: (uid: string | null) => void;
  /** Start a NEW attempt (fresh key). Ignored unless the machine allows it. */
  submit: (attempt: Attempt, online: boolean) => void;
  /** Resend the stored unconfirmed attempt, untouched. */
  retry: (online: boolean) => void;
  /**
   * Leave "unconfirmed" only after the SERVER has closed the attempt (discard_checkout_attempt): from then on that key
   * can never create an order. "exists": a sale was recorded (use retry to load it); "busy": the original request is
   * still running, ask again; "uncertain": the server could not say (offline, access revoked): nothing changes.
   * The cart is never cleared.
   */
  discard: () => Promise<"discarded" | "exists" | "busy" | "unregistered" | "uncertain">;
  /** Customer chose PromptPay: show the QR. Creates nothing in the database. */
  startQr: () => void;
  /** Back from the QR step to the payment choice. */
  back: () => void;
  /** Leave failed/awaiting states (e.g. dialog closed). Never leaves submitting/unconfirmed. */
  reset: () => void;
  newSale: () => void;
};

export const useCheckoutStore = create<CheckoutState>()((set, get) => {
  const setPhase = (phase: Phase) => {
    set({ phase });
    useCartStore.getState().setLocked(cartFrozen(phase));
  };
  const dispatch = (e: Event) => setPhase(transition(get().phase, e));

  async function send(uid: string, attempt: Attempt, retry: boolean) {
    const outcome = await submitCheckout(attempt, retry);
    const { ownerId, phase } = get();
    if (
      ownerId !== uid ||
      phase.name !== "submitting" ||
      phase.attempt !== attempt
    )
      return;
    if (outcome.kind === "unknown") return dispatch({ type: "UNKNOWN" });
    if (outcome.kind === "rejected") {
      dispatch({ type: "REJECTED", code: outcome.code });
      // failed = proven not to exist; otherwise (a retry refused before the replay lookup) it stays saved
      if (get().phase.name === "failed") {
        clearAttempt(uid);
        // the attempt is over: close its server registration so it does not count against the open limit (best effort)
        if (closesRegistration(outcome.code)) void discardAttempt(attempt.storeId, attempt.key);
      }
      return;
    }
    clearAttempt(uid);
    dispatch({ type: "RESOLVED", receipt: outcome.receipt });
    useCartStore.getState().clear(); // phase is completed, so the cart is unlocked again
  }

  // A NEW attempt is sent only after it is saved (write-ahead): if the response is lost it must still be
  // on disk. If saving fails nothing is sent and the phase does not move. A RETRY resends an attempt that
  // was already saved (or restored from storage); blocking it would strand the seller in "unconfirmed",
  // so it re-saves best effort and always sends the same attempt.
  const start = (next: Phase, uid: string | null, isRetry: boolean) => {
    if (!uid || next.name !== "submitting" || next === get().phase) return;
    // An attempt only ever goes to the Store of the scope it was made in.
    if (next.attempt.storeId !== parseScope(uid)?.storeId) return;
    const saved = saveAttempt(uid, next.attempt);
    if (!saved && !isRetry) return set({ storageError: true });
    set({ storageError: false });
    setPhase(next);
    void send(uid, next.attempt, isRetry);
  };

  return {
    ownerId: null,
    phase: { name: "reviewing" },
    storageError: false,
    bind: (uid) => {
      if (get().ownerId === uid) return;
      set({ ownerId: uid, storageError: false });
      setPhase(initialPhase(uid ? loadAttempt(uid) : null));
    },
    submit: (attempt, online) =>
      start(
        transition(get().phase, { type: "SUBMIT", attempt, online }),
        get().ownerId,
        false,
      ),
    retry: (online) =>
      start(
        transition(get().phase, { type: "RETRY", online }),
        get().ownerId,
        true,
      ),
    discard: async () => {
      const { ownerId, phase } = get();
      if (!ownerId || phase.name !== "unconfirmed") return "uncertain";
      // read back by the ORIGINAL key first; the server-side discard below is what makes "no order later" true
      const found = await findOrderByKey(phase.attempt.storeId, phase.attempt.key);
      if (found !== "none") return found;
      const res = await discardAttempt(phase.attempt.storeId, phase.attempt.key);
      if (res === "completed") return "exists";
      // "unregistered" is definite but closes NOTHING on the server (no tombstone: the key has no owner to bind one to), and a retry
      // re-registers the same key, so another tab or device holding this attempt could still complete it. The attempt is kept.
      if (res !== "discarded") return res;
      // The server closed this key for good, whatever the screen did meanwhile: drop the saved copy of THIS attempt
      // (checked by key, so another attempt saved since is never touched), even if the owner changed.
      if (loadAttempt(ownerId)?.key === phase.attempt.key) clearAttempt(ownerId);
      // Move the screen only if it still shows this attempt for this owner; otherwise a retry settles it (ATTEMPT_DISCARDED).
      if (get().ownerId === ownerId && get().phase === phase) dispatch({ type: "DISCARD" });
      return "discarded";
    },
    startQr: () => dispatch({ type: "START_QR" }),
    back: () => dispatch({ type: "BACK" }),
    reset: () => {
      set({ storageError: false });
      dispatch({ type: "CART_CHANGED" });
    },
    newSale: () => {
      set({ storageError: false });
      dispatch({ type: "NEW_SALE" });
    },
  };
});

/** True while switching Store must be refused (a sale is in flight, unconfirmed or awaiting its QR payment). */
export const useStoreSwitchBlocked = () =>
  useCheckoutStore((s) => storeSwitchBlocked(s.phase));

/** One user's phase in one Store; "reviewing" unless the store is bound to this exact scope. */
export function useCheckout(scope: string) {
  const s = useCheckoutStore();
  const mine = s.ownerId === scope;
  return {
    ...s,
    phase: mine ? s.phase : initialPhase(null),
    storageError: mine && s.storageError,
  };
}
