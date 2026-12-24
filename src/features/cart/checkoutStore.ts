import { create } from "zustand";
import { submitCheckout } from "./api/checkout";
import { parseStoredAttempt, type Attempt } from "./domain/checkout";
import {
  cartFrozen,
  initialPhase,
  transition,
  type Event,
  type Phase,
} from "./domain/checkoutMachine";
import { useCartStore } from "./store";

// Checkout lifecycle for the signed-in seller. Bound to one user at a time, like the cart: binding
// another user (or none) swaps the phase synchronously, and a server answer that arrives after the
// owner changed is dropped. Dropping is safe because the attempt is saved BEFORE it is sent and
// removed only once its outcome is known, so the next bind of that user restores it as "unconfirmed"
// and a same-key retry returns the real order.
const attemptKey = (uid: string) => `bubblion:checkout:v1:${uid}`;

function loadAttempt(uid: string): Attempt | null {
  try {
    return parseStoredAttempt(
      globalThis.localStorage?.getItem(attemptKey(uid)) ?? null,
    );
  } catch {
    return null;
  }
}
function saveAttempt(uid: string, a: Attempt | null) {
  try {
    if (a) globalThis.localStorage?.setItem(attemptKey(uid), JSON.stringify(a));
    else globalThis.localStorage?.removeItem(attemptKey(uid));
  } catch {
    // shortcut: with storage blocked an unconfirmed sale survives only until reload; upgrade if sellers report it
  }
}

type CheckoutState = {
  ownerId: string | null;
  phase: Phase;
  bind: (uid: string | null) => void;
  /** Start a NEW attempt (fresh key). Ignored unless the machine allows it. */
  submit: (attempt: Attempt, online: boolean) => void;
  /** Resend the stored unconfirmed attempt, untouched. */
  retry: (online: boolean) => void;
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

  async function send(uid: string, attempt: Attempt) {
    saveAttempt(uid, attempt); // write-ahead: if the response is lost the attempt is still on disk
    const outcome = await submitCheckout(attempt);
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
      if (get().phase.name === "failed") saveAttempt(uid, null);
      return;
    }
    saveAttempt(uid, null);
    dispatch({ type: "RESOLVED", receipt: outcome.receipt });
    useCartStore.getState().clear(); // phase is completed, so the cart is unlocked again
  }

  const start = (next: Phase, uid: string | null) => {
    if (!uid || next.name !== "submitting" || next === get().phase) return;
    setPhase(next);
    void send(uid, next.attempt);
  };

  return {
    ownerId: null,
    phase: { name: "reviewing" },
    bind: (uid) => {
      if (get().ownerId === uid) return;
      set({ ownerId: uid });
      setPhase(initialPhase(uid ? loadAttempt(uid) : null));
    },
    submit: (attempt, online) =>
      start(
        transition(get().phase, { type: "SUBMIT", attempt, online }),
        get().ownerId,
      ),
    retry: (online) =>
      start(transition(get().phase, { type: "RETRY", online }), get().ownerId),
    startQr: () => dispatch({ type: "START_QR" }),
    back: () => dispatch({ type: "BACK" }),
    reset: () => dispatch({ type: "CART_CHANGED" }),
    newSale: () => dispatch({ type: "NEW_SALE" }),
  };
});

/** The signed-in user's phase; "reviewing" unless the store is bound to this exact user. */
export function useCheckout(uid: string) {
  const s = useCheckoutStore();
  return { ...s, phase: s.ownerId === uid ? s.phase : initialPhase(null) };
}
