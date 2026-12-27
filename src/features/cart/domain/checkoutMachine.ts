import {
  provesNoOrder,
  type Attempt,
  type CheckoutErrorCode,
  type Receipt,
} from "./checkout";

// Checkout state machine, pure. One instance per signed-in seller (the owner of the state is the
// caller's job; see checkoutStore). Nothing exists in the database until `submitting` is entered, and
// the only ways out of `submitting` are a server answer (receipt / definite refusal) or "unknown".
//
//   reviewing ─START_QR─▶ awaiting_qr ─SUBMIT─▶ submitting ─RESOLVED─▶ completed ─NEW_SALE─▶ reviewing
//        └────────────────────SUBMIT────────────▲   │ ├─REJECTED─▶ failed ─SUBMIT (new attempt)─▶ …
//                                                    │ └─UNKNOWN──▶ unconfirmed ─RETRY─▶ submitting
//   `unconfirmed` exits only by the server's answer to the same attempt (same key, same payload) or by DISCARD, which the
//   store dispatches ONLY after a server read-back by that key found no order (see checkoutStore.discard). No edit, no new sale.

export type Phase =
  | { name: "reviewing" }
  | { name: "awaiting_qr" }
  | { name: "submitting"; attempt: Attempt; retry: boolean }
  | { name: "unconfirmed"; attempt: Attempt }
  | { name: "completed"; receipt: Receipt }
  | { name: "failed"; code: CheckoutErrorCode };

export type Event =
  | { type: "START_QR" }
  | { type: "BACK" }
  | { type: "SUBMIT"; attempt: Attempt; online: boolean }
  | { type: "RETRY"; online: boolean }
  | { type: "RESOLVED"; receipt: Receipt }
  | { type: "REJECTED"; code: CheckoutErrorCode }
  | { type: "UNKNOWN" }
  | { type: "DISCARD" }
  | { type: "CART_CHANGED" }
  | { type: "NEW_SALE" };

/** A saved attempt means a request may be in flight or lost: its outcome is unknown until retried. */
export const initialPhase = (saved: Attempt | null): Phase =>
  saved ? { name: "unconfirmed", attempt: saved } : { name: "reviewing" };

/** While a request exists whose outcome is not settled, the cart must not change. */
export const cartFrozen = (p: Phase) =>
  p.name === "submitting" || p.name === "unconfirmed";

/** Switching Store is refused while a sale is being sent, unconfirmed, or waiting for the customer's QR payment. */
export const storeSwitchBlocked = (p: Phase) =>
  p.name === "submitting" ||
  p.name === "unconfirmed" ||
  p.name === "awaiting_qr";

const CAN_START = new Set<Phase["name"]>([
  "reviewing",
  "awaiting_qr",
  "failed",
]);

export function transition(p: Phase, e: Event): Phase {
  switch (e.type) {
    case "START_QR":
      return p.name === "reviewing" ? { name: "awaiting_qr" } : p;
    case "BACK":
      return p.name === "awaiting_qr" ? { name: "reviewing" } : p;
    case "SUBMIT":
      // New attempts only. Ignored offline, while in flight (duplicate click), when unconfirmed
      // (only RETRY may resend, with the old attempt) and after completion.
      return e.online && CAN_START.has(p.name)
        ? { name: "submitting", attempt: e.attempt, retry: false }
        : p;
    case "RETRY":
      return e.online && p.name === "unconfirmed"
        ? { name: "submitting", attempt: p.attempt, retry: true }
        : p;
    case "RESOLVED":
      return p.name === "submitting"
        ? { name: "completed", receipt: e.receipt }
        : p;
    case "REJECTED":
      if (p.name !== "submitting") return p;
      // A refusal that came before the server's replay lookup says nothing about an earlier send.
      return p.retry && !provesNoOrder(e.code)
        ? { name: "unconfirmed", attempt: p.attempt }
        : { name: "failed", code: e.code };
    case "UNKNOWN":
      return p.name === "submitting"
        ? { name: "unconfirmed", attempt: p.attempt }
        : p;
    case "CART_CHANGED":
      return CAN_START.has(p.name) ? { name: "reviewing" } : p;
    case "DISCARD":
      return p.name === "unconfirmed" ? { name: "reviewing" } : p;
    case "NEW_SALE":
      return p.name === "completed" ? { name: "reviewing" } : p;
    default:
      return p; // unknown events (e.g. a removed ABANDON) can never change state
  }
}
