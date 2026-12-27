import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeAttempt } from "../domain/checkout";

const h = vi.hoisted(() => ({
  calls: [] as { fn: string; args: Record<string, unknown> }[],
  result: { data: null as unknown, error: null as unknown },
  thrown: null as Error | null, // a transport failure: the call itself rejects (offline, timeout, aborted)
  reg: { data: null as unknown, error: null as unknown } as { data: unknown; error: unknown } | "throw",
}));
vi.mock("@/shared/lib/supabase", () => ({
  supabase: {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      h.calls.push({ fn, args });
      if (fn !== "begin_checkout_attempt") {
        if (h.thrown) throw h.thrown;
        return h.result;
      }
      if (h.reg === "throw") throw new Error("offline");
      return h.reg;
    },
  },
}));
const { discardAttempt, previewCheckout, submitCheckout } = await import("./checkout");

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
  h.thrown = null;
  h.reg = { data: { status: "registered" }, error: null };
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
    await submitCheckout(attempt, false);
    expect(h.calls[0]).toEqual({
      fn: "begin_checkout_attempt",
      args: { p_store_id: A, p_key: attempt.key },
    });
    expect(h.calls[1]).toEqual({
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
    await expect(submitCheckout(attempt, false)).resolves.toEqual({
      kind: "rejected",
      code: "VALIDATION",
    });
  });
  it("a cross-Store variant (NOT_FOUND) maps to the catalog message", async () => {
    h.result = { data: null, error: { message: "NOT_FOUND" } };
    await expect(submitCheckout(attempt, false)).resolves.toEqual({
      kind: "rejected",
      code: "NOT_FOUND",
    });
  });
});

describe("registration before checkout (609)", () => {
  it("registers first, on a completed key too, then checks out", async () => {
    h.reg = { data: { status: "completed" }, error: null };
    h.result = { data: null, error: { message: "VALIDATION" } };
    await submitCheckout(attempt, true);
    expect(h.calls.map((c) => c.fn)).toEqual(["begin_checkout_attempt", "checkout"]);
  });
  it("a known refusal while registering is definite and checkout is never sent", async () => {
    h.reg = { data: null, error: { message: "ATTEMPT_DISCARDED" } };
    await expect(submitCheckout(attempt, true)).resolves.toEqual({ kind: "rejected", code: "ATTEMPT_DISCARDED" });
    expect(h.calls.map((c) => c.fn)).toEqual(["begin_checkout_attempt"]);
  });
  it.each([
    ["an unreadable answer", { data: { status: "?" }, error: null }],
    ["a busy key (retryable)", { data: null, error: { message: "ATTEMPT_BUSY" } }],
    ["an unsupported isolation level", { data: null, error: { message: "ISOLATION_UNSUPPORTED" } }],
    ["a network error", "throw" as const],
  ])("%s on the FIRST send: not started (definite), checkout never sent", async (_n, reg) => {
    h.reg = reg;
    await expect(submitCheckout(attempt, false)).resolves.toEqual({ kind: "rejected", code: "ATTEMPT_NOT_STARTED" });
    expect(h.calls.map((c) => c.fn)).toEqual(["begin_checkout_attempt"]);
  });
  it("the same failures on a RETRY prove nothing: unknown, the attempt is kept", async () => {
    h.reg = { data: null, error: { message: "ATTEMPT_BUSY" } };
    await expect(submitCheckout(attempt, true)).resolves.toEqual({ kind: "unknown" });
    expect(h.calls.map((c) => c.fn)).toEqual(["begin_checkout_attempt"]);
  });
  it("sends the same key to both calls", async () => {
    await submitCheckout(attempt, false);
    expect(h.calls[0]?.args.p_key).toBe(attempt.key);
    expect(h.calls[1]?.args.p_client_request_id).toBe(attempt.key);
  });
});

describe("discardAttempt transport failures", () => {
  it.each([
    ["a network exception", new TypeError("Failed to fetch")],
    ["a timeout exception", Object.assign(new Error("The operation timed out"), { name: "TimeoutError" })],
    ["an aborted request", Object.assign(new Error("aborted"), { name: "AbortError" })],
  ])("%s is uncertain (never a discard, never a throw)", async (_n, err) => {
    h.thrown = err;
    await expect(discardAttempt(A, attempt.key)).resolves.toBe("uncertain");
    expect(h.calls.map((c) => c.fn)).toEqual(["discard_checkout_attempt"]);
  });
  it("a body with a null error but no data is uncertain", async () => {
    h.result = { data: null, error: null };
    await expect(discardAttempt(A, attempt.key)).resolves.toBe("uncertain");
  });
  it("an error object without a message is uncertain", async () => {
    h.result = { data: null, error: {} };
    await expect(discardAttempt(A, attempt.key)).resolves.toBe("uncertain");
  });
});

describe("discardAttempt answer mapping", () => {
  it.each([
    ["a discarded key", { data: { status: "discarded" }, error: null }, "discarded"],
    ["a completed sale", { data: { status: "completed", order_id: "x" }, error: null }, "completed"],
    ["ATTEMPT_BUSY", { data: null, error: { message: "ATTEMPT_BUSY" } }, "busy"],
    ["ATTEMPT_UNREGISTERED", { data: null, error: { message: "ATTEMPT_UNREGISTERED" } }, "unregistered"],
    ["FORBIDDEN", { data: null, error: { message: "FORBIDDEN" } }, "uncertain"],
    ["VALIDATION", { data: null, error: { message: "VALIDATION" } }, "uncertain"],
    ["an unknown server error", { data: null, error: { message: "boom" } }, "uncertain"],
    ["a malformed body", { data: { status: "?" }, error: null }, "uncertain"],
  ])("%s -> %s", async (_n, result, expected) => {
    h.result = result;
    await expect(discardAttempt(A, attempt.key)).resolves.toBe(expected);
    expect(h.calls[0]).toEqual({ fn: "discard_checkout_attempt", args: { p_store_id: A, p_key: attempt.key } });
  });
});
