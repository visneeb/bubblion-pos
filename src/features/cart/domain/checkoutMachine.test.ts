import { describe, expect, it } from "vitest";
import { makeAttempt, type Receipt } from "./checkout";
import {
  cartFrozen,
  initialPhase,
  storeSwitchBlocked,
  transition,
  type Event,
  type Phase,
} from "./checkoutMachine";

const KEY = "11111111-1111-4111-8111-111111111111";
const V1 = "00000000-0000-0000-0000-0000000000b1";
const attempt = makeAttempt(
  {
    storeId: "33333333-3333-4333-8333-333333333333",
    items: [{ variant_id: V1, quantity: 1 }],
    method: "cash",
    cashReceived: 10000,
    expectedTotal: 8500,
  },
  KEY,
);
const receipt: Receipt = {
  order_id: KEY,
  order_no: 1,
  total_satang: 8500,
  change_given_satang: 1500,
  replayed: false,
};
const run = (p: Phase, ...es: Event[]) => es.reduce(transition, p);
const reviewing: Phase = { name: "reviewing" };
const submit: Event = { type: "SUBMIT", attempt, online: true };
const unconfirmed = run(reviewing, submit, { type: "UNKNOWN" });

describe("checkout machine", () => {
  it("cash: reviewing → submitting → completed", () => {
    expect(run(reviewing, submit).name).toBe("submitting");
    expect(run(reviewing, submit, { type: "RESOLVED", receipt })).toEqual({
      name: "completed",
      receipt,
    });
  });
  it("QR: nothing is submitted until SUBMIT; BACK returns to reviewing", () => {
    const q = run(reviewing, { type: "START_QR" });
    expect(q.name).toBe("awaiting_qr");
    expect(run(q, { type: "BACK" }).name).toBe("reviewing");
    expect(run(q, submit).name).toBe("submitting");
  });
  it("duplicate SUBMIT while submitting is ignored, even with a different attempt", () => {
    const s = run(reviewing, submit);
    expect(
      transition(s, {
        type: "SUBMIT",
        attempt: { ...attempt, key: "22222222-2222-4222-8222-222222222222" },
        online: true,
      }),
    ).toBe(s);
  });
  it("offline blocks SUBMIT and RETRY", () => {
    expect(
      transition(reviewing, { type: "SUBMIT", attempt, online: false }),
    ).toBe(reviewing);
    expect(transition(unconfirmed, { type: "RETRY", online: false })).toBe(
      unconfirmed,
    );
  });
  it("definite rejection → failed; the seller corrects and starts a NEW attempt", () => {
    const f = run(reviewing, submit, {
      type: "REJECTED",
      code: "INSUFFICIENT_CASH",
    });
    expect(f).toEqual({ name: "failed", code: "INSUFFICIENT_CASH" });
    const fixed = makeAttempt({
      storeId: "33333333-3333-4333-8333-333333333333",
      items: attempt.items,
      method: "cash",
      cashReceived: 20000,
      expectedTotal: 8500,
    });
    const s = run(f, { type: "SUBMIT", attempt: fixed, online: true });
    expect(s).toEqual({ name: "submitting", attempt: fixed, retry: false });
    expect(fixed.key).not.toBe(attempt.key);
    expect(run(f, { type: "CART_CHANGED" }).name).toBe("reviewing");
  });
  it("unknown outcome keeps the attempt; RETRY resends exactly the same object", () => {
    expect(unconfirmed).toEqual({ name: "unconfirmed", attempt });
    const again = transition(unconfirmed, { type: "RETRY", online: true });
    expect(again).toEqual({ name: "submitting", attempt, retry: true });
    expect((again as { attempt: unknown }).attempt).toBe(attempt);
  });
  it("a replayed retry completes like any other success", () => {
    const replayed = { ...receipt, replayed: true };
    expect(
      run(
        unconfirmed,
        { type: "RETRY", online: true },
        { type: "RESOLVED", receipt: replayed },
      ),
    ).toEqual({ name: "completed", receipt: replayed });
  });
  it("while unconfirmed the attempt payload cannot change and nothing else can start", () => {
    const other = { ...attempt, cashReceived: 20000 };
    const events: Event[] = [
      { type: "SUBMIT", attempt: other, online: true },
      { type: "SUBMIT", attempt, online: true },
      { type: "START_QR" },
      { type: "BACK" },
      { type: "CART_CHANGED" },
      { type: "NEW_SALE" },
      { type: "RESOLVED", receipt },
      { type: "REJECTED", code: "OUT_OF_STOCK" },
      { type: "UNKNOWN" },
    ];
    for (const e of events)
      expect(transition(unconfirmed, e)).toBe(unconfirmed);
  });
  it("there is no blind abandon: an unknown event changes nothing; DISCARD (dispatched only after a server read-back) is the one other exit", () => {
    expect(
      transition(unconfirmed, { type: "ABANDON" } as unknown as Event),
    ).toBe(unconfirmed);
    expect(transition(unconfirmed, { type: "DISCARD" })).toEqual({
      name: "reviewing",
    });
    const submitting = transition(
      { name: "reviewing" },
      { type: "SUBMIT", attempt, online: true },
    );
    expect(transition(submitting, { type: "DISCARD" })).toBe(submitting);
    expect(transition({ name: "awaiting_qr" }, { type: "DISCARD" })).toEqual({
      name: "awaiting_qr",
    });
    expect(initialPhase(attempt)).toEqual({ name: "unconfirmed", attempt });
  });
  it("on a retry, only codes raised after the server's replay lookup prove no order exists", () => {
    const retrying = transition(unconfirmed, { type: "RETRY", online: true });
    for (const code of [
      "NOT_FOUND",
      "PRODUCT_INACTIVE",
      "OUT_OF_STOCK",
      "PRICE_CHANGED",
      "INSUFFICIENT_CASH",
    ] as const)
      expect(transition(retrying, { type: "REJECTED", code })).toEqual({
        name: "failed",
        code,
      });
    for (const code of ["FORBIDDEN", "VALIDATION"] as const)
      expect(transition(retrying, { type: "REJECTED", code })).toEqual({
        name: "unconfirmed",
        attempt,
      });
  });
  it("on a first attempt every coded rejection is definite", () => {
    for (const code of ["FORBIDDEN", "VALIDATION"] as const)
      expect(run(reviewing, submit, { type: "REJECTED", code })).toEqual({
        name: "failed",
        code,
      });
  });
  it("cart is frozen only while submitting or unconfirmed", () => {
    const s = run(reviewing, submit);
    expect(cartFrozen(s)).toBe(true);
    expect(cartFrozen(unconfirmed)).toBe(true);
    for (const p of [
      reviewing,
      { name: "awaiting_qr" },
      { name: "completed", receipt },
      { name: "failed", code: "VALIDATION" },
    ] as Phase[])
      expect(cartFrozen(p)).toBe(false);
    expect(transition(s, { type: "CART_CHANGED" })).toBe(s);
    expect(run({ name: "awaiting_qr" }, { type: "CART_CHANGED" }).name).toBe(
      "reviewing",
    );
  });
  it("completed → NEW_SALE only; a double click after success cannot resubmit", () => {
    const c = run(reviewing, submit, { type: "RESOLVED", receipt });
    expect(run(c, { type: "NEW_SALE" }).name).toBe("reviewing");
    expect(transition(c, submit)).toBe(c);
    expect(transition(reviewing, { type: "RESOLVED", receipt })).toBe(
      reviewing,
    );
    expect(transition(reviewing, { type: "UNKNOWN" })).toBe(reviewing);
  });
  it("no saved attempt restores as reviewing", () =>
    expect(initialPhase(null)).toEqual({ name: "reviewing" }));
});

describe("storeSwitchBlocked", () => {
  it("blocks while a sale is being sent, unconfirmed or awaiting the QR payment", () => {
    expect(storeSwitchBlocked({ name: "submitting", attempt, retry: false })).toBe(true);
    expect(storeSwitchBlocked({ name: "unconfirmed", attempt })).toBe(true);
    expect(storeSwitchBlocked({ name: "awaiting_qr" })).toBe(true);
  });
  it("allows switching when nothing is in progress", () => {
    expect(storeSwitchBlocked({ name: "reviewing" })).toBe(false);
    expect(storeSwitchBlocked({ name: "completed", receipt })).toBe(false);
    expect(storeSwitchBlocked({ name: "failed", code: "OUT_OF_STOCK" })).toBe(false);
  });
});
