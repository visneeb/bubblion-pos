import { beforeEach, describe, expect, it, vi } from "vitest";
import { discardAttempt, findOrderByKey, submitCheckout } from "./api/checkout";
import {
  CHECKOUT_CODES,
  makeAttempt,
  type Outcome,
  type Receipt,
} from "./domain/checkout";
import { useCheckoutStore } from "./checkoutStore";
import { useCartStore } from "./store";

vi.mock("./api/checkout", () => ({
  submitCheckout: vi.fn(),
  findOrderByKey: vi.fn(),
  discardAttempt: vi.fn(),
}));
const rpc = vi.mocked(submitCheckout);
const lookup = vi.mocked(findOrderByKey);
const serverDiscard = vi.mocked(discardAttempt);

const mem = new Map<string, string>();
// ok | throws (quota/blocked) | drops (setItem silently does nothing) | absent (no localStorage at all)
let storage: "ok" | "throws" | "drops" | "absent" = "ok";
const api = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => {
    if (storage === "throws")
      throw new DOMException("quota", "QuotaExceededError");
    if (storage !== "drops") mem.set(k, v);
  },
  removeItem: (k: string) => void mem.delete(k),
};
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  get: () => (storage === "absent" ? undefined : api),
});

const V1 = "00000000-0000-0000-0000-0000000000b1";
const receipt: Receipt = {
  order_id: "11111111-1111-4111-8111-111111111111",
  order_no: 12,
  total_satang: 8500,
  change_given_satang: 1500,
  replayed: false,
};
const ok = (r: Receipt = receipt): Outcome => ({ kind: "ok", receipt: r });
const unknown: Outcome = { kind: "unknown" };
const co = () => useCheckoutStore.getState();
const cart = () => useCartStore.getState();
const mk = (cash = 10000, total = 8500) =>
  makeAttempt({
    storeId: STORE,
    items: [{ variant_id: V1, quantity: 1 }],
    method: "cash",
    cashReceived: cash,
    expectedTotal: total,
  });
const flush = () => new Promise((r) => setTimeout(r, 0));
const STORE = "33333333-3333-4333-8333-333333333333";
const sc = (uid: string) => `${uid}:${STORE}`;
const savedKey = (uid: string) => `bubblion:checkout:v1:${sc(uid)}`;
const cartKey = (uid: string) => `bubblion:cart:v1:${sc(uid)}`;

function bindAs(uid: string) {
  cart().bind(sc(uid));
  co().bind(sc(uid));
}
beforeEach(() => {
  storage = "ok";
  mem.clear();
  rpc.mockReset();
  serverDiscard.mockReset();
  lookup.mockReset();
  co().bind(null);
  cart().bind(null);
  bindAs("alice");
  cart().add(V1);
});

describe("checkout lifecycle (cash)", () => {
  it("success: saves the attempt before sending, then clears cart and attempt", async () => {
    let savedWhileSending: string | null = null;
    rpc.mockImplementation(async () => {
      savedWhileSending = mem.get(savedKey("alice")) ?? null;
      return ok();
    });
    const a = mk();
    co().submit(a, true);
    expect(co().phase.name).toBe("submitting");
    expect(cart().locked).toBe(true);
    await flush();
    expect(JSON.parse(savedWhileSending ?? "null").key).toBe(a.key);
    expect(co().phase).toEqual({ name: "completed", receipt });
    expect(cart().lines).toEqual([]);
    expect(cart().locked).toBe(false);
    expect(mem.has(savedKey("alice"))).toBe(false);
    expect(mem.has(cartKey("alice"))).toBe(false);
  });

  it("duplicate clicks while in flight send one request", async () => {
    rpc.mockResolvedValue(ok());
    const a = mk();
    co().submit(a, true);
    co().submit(a, true);
    co().submit(mk(), true);
    await flush();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("after completion a stray click cannot resubmit", async () => {
    rpc.mockResolvedValue(ok());
    co().submit(mk(), true);
    await flush();
    co().submit(mk(), true);
    await flush();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each(CHECKOUT_CODES)(
    "%s → failed with that code, attempt cleared, cart editable",
    async (code) => {
      rpc.mockResolvedValue({ kind: "rejected", code });
      co().submit(mk(), true);
      await flush();
      expect(co().phase).toEqual({ name: "failed", code });
      expect(mem.has(savedKey("alice"))).toBe(false);
      cart().add(V1);
      expect(cart().lines[0]?.qty).toBe(2);
    },
  );

  it("after a rejection a corrected attempt uses a NEW key", async () => {
    rpc
      .mockResolvedValueOnce({ kind: "rejected", code: "INSUFFICIENT_CASH" })
      .mockResolvedValueOnce(ok());
    const first = mk(5000);
    co().submit(first, true);
    await flush();
    const second = mk(10000);
    co().submit(second, true);
    await flush();
    expect(rpc.mock.calls.map((c) => c[0].key)).toEqual([
      first.key,
      second.key,
    ]);
    expect(first.key).not.toBe(second.key);
    expect(co().phase.name).toBe("completed");
  });

  it("network failure → unconfirmed: attempt kept, cart frozen, retry resends the SAME attempt", async () => {
    rpc.mockResolvedValueOnce(unknown).mockResolvedValueOnce(ok());
    const a = mk();
    co().submit(a, true);
    await flush();
    expect(co().phase).toEqual({ name: "unconfirmed", attempt: a });
    expect(JSON.parse(mem.get(savedKey("alice")) ?? "null")).toEqual(a);
    cart().add("other");
    cart().clear();
    expect(cart().lines).toEqual([{ variantId: V1, qty: 1 }]);
    co().submit(mk(20000), true); // a different payload cannot sneak in
    expect(rpc).toHaveBeenCalledTimes(1);
    co().retry(true);
    await flush();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls[1]?.[0]).toBe(rpc.mock.calls[0]?.[0]);
    expect(co().phase.name).toBe("completed");
  });

  it("server committed but the response was lost: the retry shows the ORIGINAL order (replayed)", async () => {
    const original: Receipt = { ...receipt, order_no: 41, replayed: true };
    rpc.mockResolvedValueOnce(unknown).mockResolvedValueOnce(ok(original));
    co().submit(mk(), true);
    await flush();
    co().retry(true);
    await flush();
    expect(co().phase).toEqual({ name: "completed", receipt: original });
    expect(cart().lines).toEqual([]);
    expect(mem.has(savedKey("alice"))).toBe(false);
  });

  it("repeated unknown outcomes keep the same attempt every time", async () => {
    rpc.mockResolvedValue(unknown);
    const a = mk();
    co().submit(a, true);
    await flush();
    for (let i = 0; i < 3; i++) {
      co().retry(true);
      await flush();
    }
    expect(rpc.mock.calls.map((c) => c[0])).toEqual([a, a, a, a]);
    expect(co().phase.name).toBe("unconfirmed");
  });

  it("a retry refused before the server's replay lookup (FORBIDDEN) stays unconfirmed and saved", async () => {
    rpc
      .mockResolvedValueOnce(unknown)
      .mockResolvedValueOnce({ kind: "rejected", code: "FORBIDDEN" });
    const a = mk();
    co().submit(a, true);
    await flush();
    co().retry(true);
    await flush();
    expect(co().phase).toEqual({ name: "unconfirmed", attempt: a });
    expect(mem.has(savedKey("alice"))).toBe(true);
  });

  it("a retry refused after the lookup (OUT_OF_STOCK) proves there is no order: failed, attempt cleared", async () => {
    rpc
      .mockResolvedValueOnce(unknown)
      .mockResolvedValueOnce({ kind: "rejected", code: "OUT_OF_STOCK" });
    co().submit(mk(), true);
    await flush();
    co().retry(true);
    await flush();
    expect(co().phase).toEqual({ name: "failed", code: "OUT_OF_STOCK" });
    expect(mem.has(savedKey("alice"))).toBe(false);
    expect(cart().locked).toBe(false);
  });

  it("offline: nothing is sent for a new attempt or a retry", async () => {
    co().submit(mk(), false);
    expect(co().phase.name).toBe("reviewing");
    expect(rpc).not.toHaveBeenCalled();
    rpc.mockResolvedValue(unknown);
    co().submit(mk(), true);
    await flush();
    co().retry(false);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(co().phase.name).toBe("unconfirmed");
  });

  it("a reload restores a saved attempt as unconfirmed with the cart frozen", () => {
    const a = mk();
    mem.set(savedKey("alice"), JSON.stringify(a));
    co().bind(null);
    cart().bind(null);
    bindAs("alice");
    expect(co().phase).toEqual({ name: "unconfirmed", attempt: a });
    expect(cart().locked).toBe(true);
    cart().add("x");
    expect(cart().lines).toEqual([{ variantId: V1, qty: 1 }]);
  });

  it("junk in storage is ignored", () => {
    mem.set(savedKey("alice"), "{nope");
    co().bind(null);
    bindAs("alice");
    expect(co().phase.name).toBe("reviewing");
  });
});

describe("checkout lifecycle (PromptPay)", () => {
  const qrAttempt = () =>
    makeAttempt({
      storeId: STORE,
      items: [{ variant_id: V1, quantity: 1 }],
      method: "promptpay_qr",
      cashReceived: 0,
      expectedTotal: 8500,
    });
  it("choosing PromptPay creates nothing: no request, no saved attempt, cart still editable", () => {
    co().startQr();
    expect(co().phase.name).toBe("awaiting_qr");
    expect(rpc).not.toHaveBeenCalled();
    expect(mem.has(savedKey("alice"))).toBe(false);
    expect(cart().locked).toBe(false);
    co().back();
    expect(co().phase.name).toBe("reviewing");
  });
  it("only the confirmed submit calls checkout, with method promptpay_qr and cash 0", async () => {
    rpc.mockResolvedValue(ok({ ...receipt, change_given_satang: null }));
    co().startQr();
    const a = qrAttempt();
    co().submit(a, true);
    await flush();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0]?.[0]).toMatchObject({
      method: "promptpay_qr",
      cashReceived: 0,
      expectedTotal: 8500,
    });
    expect(co().phase).toMatchObject({
      name: "completed",
      receipt: { change_given_satang: null },
    });
    expect(cart().lines).toEqual([]);
  });
  it("lost response: retry resends the same QR attempt and returns the original order", async () => {
    const original: Receipt = {
      ...receipt,
      order_no: 30,
      change_given_satang: null,
      replayed: true,
    };
    rpc.mockResolvedValueOnce(unknown).mockResolvedValueOnce(ok(original));
    const a = qrAttempt();
    co().startQr();
    co().submit(a, true);
    await flush();
    expect(co().phase).toEqual({ name: "unconfirmed", attempt: a });
    co().retry(true);
    await flush();
    expect(rpc.mock.calls[1]?.[0]).toBe(a);
    expect(co().phase).toEqual({ name: "completed", receipt: original });
  });
  it("a refused QR sale returns to a fresh attempt next time (new key)", async () => {
    rpc
      .mockResolvedValueOnce({ kind: "rejected", code: "OUT_OF_STOCK" })
      .mockResolvedValueOnce(ok());
    const a = qrAttempt();
    co().startQr();
    co().submit(a, true);
    await flush();
    expect(co().phase).toEqual({ name: "failed", code: "OUT_OF_STOCK" });
    const b = qrAttempt();
    co().submit(b, true);
    await flush();
    expect(a.key).not.toBe(b.key);
  });
  it("offline: PromptPay confirmation sends nothing", () => {
    co().startQr();
    co().submit(qrAttempt(), false);
    expect(rpc).not.toHaveBeenCalled();
    expect(co().phase.name).toBe("awaiting_qr");
  });
});

describe("persistence failure: no attempt is sent unless it was saved first", () => {
  it.each(["throws", "drops", "absent"] as const)(
    "storage %s: cash submit sends nothing, phase and cart unchanged, error flagged",
    async (mode) => {
      storage = mode;
      co().submit(mk(), true);
      await flush();
      expect(rpc).not.toHaveBeenCalled();
      expect(co().phase.name).toBe("reviewing");
      expect(co().storageError).toBe(true);
      expect(cart().locked).toBe(false);
      cart().add(V1);
      expect(cart().lines[0]?.qty).toBe(2);
    },
  );
  it.each(["throws", "drops", "absent"] as const)(
    "storage %s: PromptPay confirm sends nothing and stays on the QR step",
    async (mode) => {
      co().startQr();
      storage = mode;
      co().submit(
        makeAttempt({
          storeId: STORE,
          items: [{ variant_id: V1, quantity: 1 }],
          method: "promptpay_qr",
          cashReceived: 0,
          expectedTotal: 8500,
        }),
        true,
      );
      await flush();
      expect(rpc).not.toHaveBeenCalled();
      expect(co().phase.name).toBe("awaiting_qr");
      expect(co().storageError).toBe(true);
    },
  );
  it("after a failed save from a FAILED sale, the phase stays failed and nothing is sent", async () => {
    rpc.mockResolvedValueOnce({ kind: "rejected", code: "INSUFFICIENT_CASH" });
    co().submit(mk(5000), true);
    await flush();
    storage = "throws";
    co().submit(mk(10000), true);
    await flush();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(co().phase).toEqual({ name: "failed", code: "INSUFFICIENT_CASH" });
    expect(co().storageError).toBe(true);
  });
  it("recoverable: once storage works again the same cart checks out normally and the flag clears", async () => {
    storage = "throws";
    co().submit(mk(), true);
    expect(co().storageError).toBe(true);
    storage = "ok";
    rpc.mockResolvedValue(ok());
    const a = mk();
    co().submit(a, true);
    await flush();
    expect(co().storageError).toBe(false);
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc.mock.calls[0]?.[0]).toBe(a);
    expect(co().phase.name).toBe("completed");
  });
  it("the attempt is on disk, byte for byte, BEFORE the request leaves", async () => {
    let onDisk: string | null = null;
    const a = mk();
    rpc.mockImplementation(async () => {
      onDisk = mem.get(savedKey("alice")) ?? null;
      return ok();
    });
    co().submit(a, true);
    expect(mem.get(savedKey("alice"))).toBe(JSON.stringify(a)); // already saved, synchronously, before any await
    await flush();
    expect(onDisk).toBe(JSON.stringify(a));
  });
  it("retry of an already-saved attempt still works if storage later breaks, with the same key and payload", async () => {
    rpc
      .mockResolvedValueOnce(unknown)
      .mockResolvedValueOnce(ok({ ...receipt, replayed: true }));
    const a = mk();
    co().submit(a, true);
    await flush();
    storage = "throws";
    co().retry(true);
    await flush();
    expect(rpc.mock.calls[1]?.[0]).toBe(a);
    expect(co().phase).toMatchObject({
      name: "completed",
      receipt: { replayed: true },
    });
  });
  it("a failed save does not leave a half-written attempt that a reload would resurrect as unconfirmed", () => {
    storage = "drops";
    co().submit(mk(), true);
    expect(mem.has(savedKey("alice"))).toBe(false);
    co().bind(null);
    cart().bind(null);
    storage = "ok";
    bindAs("alice");
    expect(co().phase.name).toBe("reviewing");
  });
});

describe("account switching during checkout", () => {
  it("the next seller sees a clean, unlocked checkout and cannot see or resolve the first seller's sale", async () => {
    let resolve: (o: Outcome) => void = () => {};
    rpc.mockImplementationOnce(
      () => new Promise<Outcome>((r) => (resolve = r)),
    );
    const a = mk();
    co().submit(a, true);
    co().bind(null);
    cart().bind(null);
    bindAs("bob");
    expect(co().phase.name).toBe("reviewing");
    expect(cart().lines).toEqual([]);
    expect(cart().locked).toBe(false);
    resolve(ok()); // alice's response arrives while bob is signed in
    await flush();
    expect(co().ownerId).toBe(sc("bob"));
    expect(co().phase.name).toBe("reviewing");
    expect(mem.has(cartKey("alice"))).toBe(true); // her cart is untouched
    expect(JSON.parse(mem.get(savedKey("alice")) ?? "null")).toEqual(a); // and her attempt still saved
    expect(mem.has(savedKey("bob"))).toBe(false);
  });

  it("when alice returns she gets her attempt back and a retry yields the original order", async () => {
    let resolve: (o: Outcome) => void = () => {};
    rpc.mockImplementationOnce(
      () => new Promise<Outcome>((r) => (resolve = r)),
    );
    const a = mk();
    co().submit(a, true);
    co().bind(null);
    cart().bind(null);
    bindAs("bob");
    co().bind(null);
    cart().bind(null);
    bindAs("alice");
    expect(co().phase).toEqual({ name: "unconfirmed", attempt: a });
    resolve(ok()); // late answer for the old in-memory attempt is ignored (phase is no longer that submitting)
    await flush();
    expect(co().phase.name).toBe("unconfirmed");
    rpc.mockResolvedValueOnce(ok({ ...receipt, replayed: true }));
    co().retry(true);
    await flush();
    expect(rpc.mock.calls[1]?.[0]).toEqual(a);
    expect(co().phase).toMatchObject({
      name: "completed",
      receipt: { replayed: true },
    });
  });
});

const STORE_B = "44444444-4444-4444-8444-444444444444";
const scB = (uid: string) => `${uid}:${STORE_B}`;

describe("Store switching during checkout", () => {
  it("a sale in flight in Store A is not shown in Store B, and its answer cannot resolve anything there", async () => {
    let resolve: (o: Outcome) => void = () => {};
    rpc.mockImplementationOnce(
      () => new Promise<Outcome>((r) => (resolve = r)),
    );
    const a = mk();
    co().submit(a, true);
    expect(co().phase.name).toBe("submitting");
    co().bind(null);
    cart().bind(null);
    cart().bind(scB("alice"));
    co().bind(scB("alice"));
    expect(co().phase.name).toBe("reviewing");
    expect(cart().lines).toEqual([]);
    expect(cart().locked).toBe(false);
    resolve(ok());
    await flush();
    expect(co().ownerId).toBe(scB("alice"));
    expect(co().phase.name).toBe("reviewing");
    expect(mem.has(savedKey("alice"))).toBe(true); // Store A keeps its own saved attempt
    expect(mem.has(`bubblion:checkout:v1:${scB("alice")}`)).toBe(false);
  });

  it("back in Store A the unconfirmed attempt returns with its original key, still addressed to Store A", async () => {
    let resolve: (o: Outcome) => void = () => {};
    rpc.mockImplementationOnce(
      () => new Promise<Outcome>((r) => (resolve = r)),
    );
    const a = mk();
    co().submit(a, true);
    co().bind(null);
    cart().bind(null);
    bindAs("alice");
    expect(co().phase).toEqual({ name: "unconfirmed", attempt: a });
    expect(a.storeId).toBe(STORE);
    resolve(ok());
    await flush();
  });

  it("an attempt made for another Store is never sent from this scope", () => {
    const foreign = makeAttempt({
      storeId: STORE_B,
      items: [{ variant_id: V1, quantity: 1 }],
      method: "cash",
      cashReceived: 10000,
      expectedTotal: 8500,
    });
    co().submit(foreign, true);
    expect(rpc).not.toHaveBeenCalled();
    expect(co().phase.name).toBe("reviewing");
  });

  it("a saved attempt found under the wrong Store's scope is not restored", () => {
    const foreign = makeAttempt({
      storeId: STORE_B,
      items: [{ variant_id: V1, quantity: 1 }],
      method: "cash",
      cashReceived: 10000,
      expectedTotal: 8500,
    });
    co().bind(null);
    cart().bind(null);
    mem.set(savedKey("alice"), JSON.stringify(foreign)); // planted under Store A's key
    bindAs("alice");
    expect(co().phase.name).toBe("reviewing");
  });

  it("a scope that is not user:store binds nothing and restores nothing", () => {
    co().bind(null);
    cart().bind(null);
    mem.set("bubblion:checkout:v1:alice", JSON.stringify(mk()));
    co().bind("alice");
    expect(co().phase.name).toBe("reviewing");
  });
});

// UI/state logic with a mocked server. That the database refuses a revoked member and replays by key is covered by pgTAP 14.
describe("server-side discard of an unconfirmed sale", () => {
  async function unconfirmed() {
    rpc.mockResolvedValueOnce(unknown);
    co().submit(mk(), true);
    await flush();
    expect(co().phase.name).toBe("unconfirmed");
    return (co().phase as { attempt: { key: string } }).attempt;
  }
  beforeEach(() => vi.restoreAllMocks());

  it("no wait: right after sending, a read-back by the ORIGINAL key then the server discard; success clears the attempt, the cart is kept and unlocked", async () => {
    const a = await unconfirmed();
    lookup.mockResolvedValueOnce("none");
    serverDiscard.mockResolvedValueOnce("discarded");
    expect(await co().discard()).toBe("discarded");
    expect(lookup).toHaveBeenCalledWith(STORE, a.key);
    expect(serverDiscard).toHaveBeenCalledWith(STORE, a.key);
    expect(co().phase.name).toBe("reviewing");
    expect(mem.has(savedKey("alice"))).toBe(false);
    expect(cart().lines).toHaveLength(1);
    expect(cart().locked).toBe(false);
  });
  it("a read-back of none alone never discards: the server must confirm", async () => {
    await unconfirmed();
    lookup.mockResolvedValueOnce("none");
    serverDiscard.mockResolvedValueOnce("uncertain");
    expect(await co().discard()).toBe("uncertain");
    expect(co().phase.name).toBe("unconfirmed");
    expect(mem.has(savedKey("alice"))).toBe(true);
    expect(cart().locked).toBe(true);
  });
  it("an order exists (read-back): refused without calling discard, a retry then returns it (never deducted twice)", async () => {
    await unconfirmed();
    lookup.mockResolvedValueOnce("exists");
    expect(await co().discard()).toBe("exists");
    expect(serverDiscard).not.toHaveBeenCalled();
    expect(co().phase.name).toBe("unconfirmed");
    rpc.mockResolvedValueOnce(ok({ ...receipt, replayed: true }));
    co().retry(true);
    await flush();
    expect(co().phase.name).toBe("completed");
  });
  it("the sale committed while discarding (server says completed): attempt kept, shown as existing", async () => {
    await unconfirmed();
    lookup.mockResolvedValueOnce("none");
    serverDiscard.mockResolvedValueOnce("completed");
    expect(await co().discard()).toBe("exists");
    expect(co().phase.name).toBe("unconfirmed");
    expect(mem.has(savedKey("alice"))).toBe(true);
  });
  it("the original request is still processing: busy, everything kept, the same key can be discarded again", async () => {
    const a = await unconfirmed();
    lookup.mockResolvedValue("none");
    serverDiscard.mockResolvedValueOnce("busy").mockResolvedValueOnce("discarded");
    expect(await co().discard()).toBe("busy");
    expect(co().phase.name).toBe("unconfirmed");
    expect(mem.has(savedKey("alice"))).toBe(true);
    expect(await co().discard()).toBe("discarded");
    expect(serverDiscard).toHaveBeenNthCalledWith(2, STORE, a.key);
  });
  it("the server cannot say (revoked membership, offline): refused, attempt and cart untouched", async () => {
    await unconfirmed();
    lookup.mockResolvedValueOnce("uncertain");
    expect(await co().discard()).toBe("uncertain");
    expect(serverDiscard).not.toHaveBeenCalled();
    expect(co().phase.name).toBe("unconfirmed");
    expect(mem.has(savedKey("alice"))).toBe(true);
    expect(cart().locked).toBe(true);
  });
  it("only an unconfirmed sale can be discarded", async () => {
    expect(await co().discard()).toBe("uncertain"); // reviewing
    expect(lookup).not.toHaveBeenCalled();
    expect(serverDiscard).not.toHaveBeenCalled();
  });
  it("the owner changed while the server call was in flight: the server discarded it, so alice's saved copy is cleared and bob is untouched", async () => {
    await unconfirmed();
    lookup.mockResolvedValueOnce("none");
    serverDiscard.mockImplementationOnce(async () => {
      bindAs("bob");
      return "discarded";
    });
    expect(await co().discard()).toBe("discarded");
    expect(co().phase.name).toBe("reviewing"); // bob's screen, not alice's
    expect(mem.has(savedKey("alice"))).toBe(false);
    bindAs("alice");
    expect(co().phase.name).toBe("reviewing"); // nothing to restore: no misleading "unconfirmed" for a closed key
  });
  it("the owner changed and the server says completed or busy: alice's saved attempt is kept", async () => {
    await unconfirmed();
    lookup.mockResolvedValue("none");
    serverDiscard.mockImplementationOnce(async () => {
      bindAs("bob");
      return "busy";
    });
    expect(await co().discard()).toBe("busy");
    expect(mem.has(savedKey("alice"))).toBe(true);
    bindAs("alice");
    expect(co().phase.name).toBe("unconfirmed");
    serverDiscard.mockResolvedValueOnce("completed");
    expect(await co().discard()).toBe("exists");
    expect(mem.has(savedKey("alice"))).toBe(true);
  });
  it("a newer attempt saved meanwhile is never cleared by a discard of the older key", async () => {
    const a = await unconfirmed();
    lookup.mockResolvedValueOnce("none");
    serverDiscard.mockImplementationOnce(async () => {
      mem.set(savedKey("alice"), JSON.stringify({ ...mk(), key: "55555555-5555-4555-8555-555555555555" }));
      return "discarded";
    });
    expect(await co().discard()).toBe("discarded");
    expect(JSON.parse(mem.get(savedKey("alice")) ?? "{}").key).not.toBe(a.key);
  });
  it("two discard requests for one attempt: the second finds nothing to discard and changes nothing", async () => {
    await unconfirmed();
    lookup.mockResolvedValue("none");
    serverDiscard.mockResolvedValue("discarded");
    const [x, y] = await Promise.all([co().discard(), co().discard()]);
    expect([x, y]).toContain("discarded");
    expect(co().phase.name).toBe("reviewing");
    expect(mem.has(savedKey("alice"))).toBe(false);
    expect(cart().lines).toHaveLength(1);
  });
  it("uncertain, then a retry recovers the real state: a discarded key ends 'failed' with the cart kept", async () => {
    await unconfirmed();
    lookup.mockResolvedValueOnce("none");
    serverDiscard.mockResolvedValueOnce("uncertain");
    expect(await co().discard()).toBe("uncertain");
    rpc.mockResolvedValueOnce({ kind: "rejected", code: "ATTEMPT_DISCARDED" });
    co().retry(true);
    await flush();
    expect(co().phase.name).toBe("failed");
    expect(cart().lines).toHaveLength(1);
    expect(cart().locked).toBe(false);
  });
  it("a definite refusal after registration closes the registration best-effort, a refusal before it does not", async () => {
    rpc.mockResolvedValueOnce({ kind: "rejected", code: "OUT_OF_STOCK" });
    co().submit(mk(), true);
    await flush();
    expect(serverDiscard).toHaveBeenCalledTimes(1);
    expect(co().phase.name).toBe("failed");
    serverDiscard.mockClear();
    co().reset();
    rpc.mockResolvedValueOnce({ kind: "rejected", code: "ATTEMPT_NOT_STARTED" });
    co().submit(mk(), true);
    await flush();
    expect(serverDiscard).not.toHaveBeenCalled();
  });
  it("ATTEMPT_UNREGISTERED (purged / never registered) is definite but closes nothing: attempt, saved copy and cart are all kept", async () => {
    const a = await unconfirmed();
    lookup.mockResolvedValueOnce("none"); // server-confirmed no order at read-back
    serverDiscard.mockResolvedValueOnce("unregistered");
    expect(await co().discard()).toBe("unregistered");
    expect(co().phase.name).toBe("unconfirmed");
    expect(JSON.parse(mem.get(savedKey("alice")) ?? "{}").key).toBe(a.key);
    expect(cart().lines).toHaveLength(1);
    expect(cart().locked).toBe(true);
  });
  it("ATTEMPT_UNREGISTERED never asks the server for anything else and the same key can be retried", async () => {
    const a = await unconfirmed();
    lookup.mockResolvedValue("none");
    serverDiscard.mockResolvedValueOnce("unregistered");
    expect(await co().discard()).toBe("unregistered");
    rpc.mockResolvedValueOnce(ok({ ...receipt, replayed: true }));
    co().retry(true);
    await flush();
    expect(rpc.mock.calls.at(-1)?.[0]).toMatchObject({ key: a.key });
    expect(co().phase.name).toBe("completed");
  });
  it("a completed sale found by the read-back is never reported as unregistered or cleared", async () => {
    await unconfirmed();
    lookup.mockResolvedValueOnce("exists");
    expect(await co().discard()).toBe("exists");
    expect(serverDiscard).not.toHaveBeenCalled();
    expect(mem.has(savedKey("alice"))).toBe(true);
  });
  it("a Store switch during the request: the discard of Store A's key clears only Store A's saved attempt", async () => {
    await unconfirmed();
    const keyB = scB("alice");
    const other = JSON.stringify({ ...mk(), storeId: STORE_B, key: "66666666-6666-4666-8666-666666666666" });
    mem.set("bubblion:checkout:v1:" + keyB, other);
    lookup.mockResolvedValueOnce("none");
    serverDiscard.mockImplementationOnce(async () => {
      co().bind(keyB);
      cart().bind(keyB);
      return "discarded";
    });
    expect(await co().discard()).toBe("discarded");
    expect(mem.has(savedKey("alice"))).toBe(false);
    expect(mem.get("bubblion:checkout:v1:" + keyB)).toBe(other);
    expect(co().phase.name).toBe("unconfirmed"); // Store B's own restored attempt, not touched by A's answer
  });
  it("every non-discarded outcome leaves the cart exactly as it was", async () => {
    await unconfirmed();
    const before = JSON.stringify(cart().lines);
    for (const r of ["busy", "unregistered", "uncertain", "completed"] as const) {
      lookup.mockResolvedValueOnce("none");
      serverDiscard.mockResolvedValueOnce(r);
      await co().discard();
      expect(JSON.stringify(cart().lines)).toBe(before);
      expect(co().phase.name).toBe("unconfirmed");
    }
  });
  it.each(["a network exception", "a timeout", "a malformed body", "an unknown server error"])(
    "%s (the API reports uncertain): nothing is cleared, a retry uses the original key, a later confirmed discard clears only that attempt",
    async () => {
      const a = await unconfirmed();
      const savedBefore = mem.get(savedKey("alice"));
      const cartBefore = JSON.stringify(cart().lines);
      lookup.mockResolvedValue("none");
      serverDiscard.mockResolvedValueOnce("uncertain");
      expect(await co().discard()).toBe("uncertain");
      expect(co().phase.name).toBe("unconfirmed");
      expect((co().phase as { attempt: { key: string } }).attempt.key).toBe(a.key);
      expect(mem.get(savedKey("alice"))).toBe(savedBefore);
      expect(JSON.parse(savedBefore ?? "{}").key).toBe(a.key);
      expect(JSON.stringify(cart().lines)).toBe(cartBefore);
      expect(cart().locked).toBe(true);
      // a retry resends the ORIGINAL attempt (same key)
      rpc.mockResolvedValueOnce(unknown);
      co().retry(true);
      await flush();
      expect(rpc.mock.calls.at(-1)?.[0]).toMatchObject({ key: a.key });
      expect(co().phase.name).toBe("unconfirmed");
      expect(mem.get(savedKey("alice"))).toBe(savedBefore);
      // a later confirmed discard clears only the matching attempt; a newer one saved meanwhile stays
      serverDiscard.mockImplementationOnce(async () => {
        co().bind(null);
        mem.set(savedKey("alice"), JSON.stringify({ ...mk(), key: "77777777-7777-4777-8777-777777777777" }));
        bindAs("alice");
        return "discarded";
      });
      expect(await co().discard()).toBe("discarded");
      expect(JSON.parse(mem.get(savedKey("alice")) ?? "{}").key).toBe("77777777-7777-4777-8777-777777777777");
    },
  );
  it("a retry of a discarded key (ATTEMPT_DISCARDED) proves no order: failed, attempt cleared", async () => {
    await unconfirmed();
    rpc.mockResolvedValueOnce({ kind: "rejected", code: "ATTEMPT_DISCARDED" });
    co().retry(true);
    await flush();
    expect(co().phase.name).toBe("failed");
    expect(mem.has(savedKey("alice"))).toBe(false);
  });
  it("a retry refused with STORE_ARCHIVED (raised after the replay lookup) proves no order: failed, attempt cleared", async () => {
    await unconfirmed();
    rpc.mockResolvedValueOnce({ kind: "rejected", code: "STORE_ARCHIVED" });
    co().retry(true);
    await flush();
    expect(co().phase.name).toBe("failed");
    expect(mem.has(savedKey("alice"))).toBe(false);
  });
});
