import { z } from "zod";
import { supabase } from "@/shared/lib/supabase";
import {
  errorMessage,
  interpretResponse,
  previewSchema,
  CHECKOUT_CODES,
  type Attempt,
  type CheckoutErrorCode,
  type CheckoutItem,
  type Outcome,
  type Preview,
} from "../domain/checkout";

/** Server-priced preview. Display only: checkout re-prices everything itself. Throws on any failure. */
export async function previewCheckout(
  storeId: string,
  items: CheckoutItem[],
): Promise<Preview> {
  const { data, error } = await supabase.rpc("preview_checkout", {
    p_store_id: storeId,
    p_items: items,
  });
  if (error) throw error;
  return previewSchema.parse(data);
}

export function previewErrorMessage(err: unknown): string {
  const msg =
    err instanceof Error ? err.message : (err as { message?: string })?.message;
  const code = CHECKOUT_CODES.find((c) => c === msg?.trim());
  return code
    ? errorMessage(code)
    : "Couldn’t load the order total. Check your connection and try again.";
}

/**
 * Read-only: does a sale with this key exist? "exists" / "none" are server answers; anything else (refused because the
 * membership is gone, offline, an unreadable body) is "uncertain" and never allows a discard.
 */
export async function findOrderByKey(
  storeId: string,
  key: string,
): Promise<"exists" | "none" | "uncertain"> {
  try {
    const { data, error } = await supabase.rpc("find_order_by_request_key", {
      p_store_id: storeId,
      p_key: key,
    });
    if (error) return "uncertain";
    const r = z.object({ found: z.boolean() }).safeParse(data);
    if (!r.success) return "uncertain";
    return r.data.found ? "exists" : "none";
  } catch {
    return "uncertain";
  }
}

/**
 * Asks the SERVER to close an unresolved attempt for good (migration 608). "discarded": from now on no request with this
 * key can create an order; "completed": it already did (load it with a retry); "busy": a checkout for this key is still
 * running, ask again; anything else (revoked access, offline, unreadable answer) is "uncertain" and changes nothing.
 */
export async function discardAttempt(
  storeId: string,
  key: string,
): Promise<"discarded" | "completed" | "busy" | "unregistered" | "uncertain"> {
  try {
    const { data, error } = await supabase.rpc("discard_checkout_attempt", {
      p_store_id: storeId,
      p_key: key,
    });
    if (error) {
      const msg = error.message?.trim();
      if (msg === "ATTEMPT_BUSY") return "busy";
      // Definite answer: the server holds no registration for this key (never registered, or purged after 7 days).
      // It writes NOTHING, so it is not a discard: the key is not closed (see checkoutStore.discard).
      if (msg === "ATTEMPT_UNREGISTERED") return "unregistered";
      return "uncertain";
    }
    const r = z.object({ status: z.enum(["discarded", "completed"]) }).safeParse(data);
    return r.success ? r.data.status : "uncertain";
  } catch {
    return "uncertain";
  }
}

/**
 * Registers the attempt's key for this seller + Store (migration 609). The server only checks out and discards keys it
 * knows, so this commits BEFORE checkout is sent. Idempotent (same key, same seller + Store). Never throws.
 */
async function registerAttempt(
  attempt: Attempt,
): Promise<{ kind: "ok" } | { kind: "rejected"; code: CheckoutErrorCode } | { kind: "unknown" }> {
  try {
    const { data, error } = await supabase.rpc("begin_checkout_attempt", {
      p_store_id: attempt.storeId,
      p_key: attempt.key,
    });
    if (error) {
      const code = CHECKOUT_CODES.find((c) => c === error.message?.trim());
      return code ? { kind: "rejected", code } : { kind: "unknown" }; // ATTEMPT_BUSY, ISOLATION_UNSUPPORTED, network...
    }
    return z.object({ status: z.enum(["registered", "completed"]) }).safeParse(data).success
      ? { kind: "ok" }
      : { kind: "unknown" };
  } catch {
    return { kind: "unknown" };
  }
}

/**
 * Registers the key, then sends one attempt exactly as stored. Never throws: anything that is not a recognised server
 * answer is "unknown" so the caller keeps the attempt (and its key) for a same-payload retry.
 * An unreadable registration answer on the FIRST send means checkout was never sent: that is a definite "not started"
 * (nothing can exist), but on a RETRY it proves nothing about the earlier send, so it stays unknown.
 */
export async function submitCheckout(attempt: Attempt, retry: boolean): Promise<Outcome> {
  const reg = await registerAttempt(attempt);
  if (reg.kind === "rejected") return reg;
  if (reg.kind === "unknown")
    return retry ? { kind: "unknown" } : { kind: "rejected", code: "ATTEMPT_NOT_STARTED" };
  try {
    const { data, error } = await supabase.rpc("checkout", {
      p_store_id: attempt.storeId,
      p_client_request_id: attempt.key,
      p_items: attempt.items,
      p_payment_method: attempt.method,
      p_cash_received_satang: attempt.cashReceived,
      p_expected_total_satang: attempt.expectedTotal,
    });
    return interpretResponse({ data, error });
  } catch {
    return { kind: "unknown" };
  }
}
