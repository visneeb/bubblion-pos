import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeAttempt } from "../domain/checkout";

const h = vi.hoisted(() => ({
  calls: [] as { fn: string; args: Record<string, unknown> }[],
  result: { data: null as unknown, error: null as unknown },
}));
vi.mock("@/shared/lib/supabase", () => ({
  supabase: {
    rpc: async (fn: string, args: Record<string, unknown>) => (
      h.calls.push({ fn, args }),
      h.result
    ),
  },
}));
const { previewCheckout, submitCheckout } = await import("./checkout");

const A = "33333333-3333-4333-8333-333333333333";
const V = "00000000-0000-0000-0000-0000000000b1";
const attempt = makeAttempt({
  storeId: A,
  items: [{ variant_id: V, quantity: 1 }],
  method: "cash",
  cashReceived: 10000,
  expectedTotal: 8500,
});

beforeEach(() => {
  h.calls = [];
  h.result = { data: null, error: null };
});

describe("checkout RPC arguments", () => {
  it("preview_checkout sends p_store_id", async () => {
    h.result = { data: { total_satang: 0, lines: [] }, error: null };
    await previewCheckout(A, [{ variant_id: V, quantity: 1 }]);
    expect(h.calls[0]).toEqual({
      fn: "preview_checkout",
      args: { p_store_id: A, p_items: [{ variant_id: V, quantity: 1 }] },
    });
  });
  it("checkout sends the attempt's own Store and key, unchanged", async () => {
    await submitCheckout(attempt);
    expect(h.calls[0]).toEqual({
      fn: "checkout",
      args: {
        p_store_id: A,
        p_client_request_id: attempt.key,
        p_items: attempt.items,
        p_payment_method: "cash",
        p_cash_received_satang: 10000,
        p_expected_total_satang: 8500,
      },
    });
  });
  it("a replay refused for another Store (VALIDATION) is a definite refusal, not 'unknown'", async () => {
    h.result = { data: null, error: { message: "VALIDATION" } };
    await expect(submitCheckout(attempt)).resolves.toEqual({
      kind: "rejected",
      code: "VALIDATION",
    });
  });
  it("a cross-Store variant (NOT_FOUND) maps to the catalog message", async () => {
    h.result = { data: null, error: { message: "NOT_FOUND" } };
    await expect(submitCheckout(attempt)).resolves.toEqual({
      kind: "rejected",
      code: "NOT_FOUND",
    });
  });
});
