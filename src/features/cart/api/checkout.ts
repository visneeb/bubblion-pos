import { supabase } from "@/shared/lib/supabase";
import {
  errorMessage,
  interpretResponse,
  previewSchema,
  CHECKOUT_CODES,
  type Attempt,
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
 * Sends one attempt, exactly as stored. Never throws: anything that is not a recognised server answer
 * is reported as "unknown" so the caller keeps the attempt (and its key) for a same-payload retry.
 */
export async function submitCheckout(attempt: Attempt): Promise<Outcome> {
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
