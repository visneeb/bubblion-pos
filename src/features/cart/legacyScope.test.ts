import { describe, expect, it } from "vitest";
import { attemptStorageKey } from "./checkoutStore";
import { adoptLegacyScope } from "./legacyScope";
import { cartStorageKey } from "./store";

const U = "u1";
const S = "33333333-3333-4333-8333-333333333333";
const scope = `${U}:${S}`;
const mkLs = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return {
    m,
    ls: {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    },
  };
};
const oldAttempt = {
  key: "11111111-1111-4111-8111-111111111111",
  items: [{ variant_id: "00000000-0000-0000-0000-0000000000b1", quantity: 1 }],
  method: "cash",
  cashReceived: 10000,
  expectedTotal: 8500,
};

describe("adoptLegacyScope (pre-M6 per-user storage -> user + Store)", () => {
  it("moves the cart and adds the Store to a saved sale, keeping its key", () => {
    const { m, ls } = mkLs({
      [`bubblion:cart:v1:${U}`]: '[{"variantId":"v","qty":1}]',
      [`bubblion:checkout:v1:${U}`]: JSON.stringify(oldAttempt),
    });
    adoptLegacyScope(U, S, scope, ls);
    expect(m.get(cartStorageKey(scope))).toBe('[{"variantId":"v","qty":1}]');
    expect(JSON.parse(m.get(attemptStorageKey(scope)) ?? "null")).toEqual({
      ...oldAttempt,
      storeId: S,
    });
    expect(m.has(`bubblion:cart:v1:${U}`)).toBe(false);
    expect(m.has(`bubblion:checkout:v1:${U}`)).toBe(false);
  });
  it("never overwrites a newer value already stored for the scope", () => {
    const { m, ls } = mkLs({
      [`bubblion:cart:v1:${U}`]: "old",
      [cartStorageKey(scope)]: "new",
    });
    adoptLegacyScope(U, S, scope, ls);
    expect(m.get(cartStorageKey(scope))).toBe("new");
  });
  it("does nothing when there is no legacy data, and survives unreadable data", () => {
    const empty = mkLs();
    adoptLegacyScope(U, S, scope, empty.ls);
    expect(empty.m.size).toBe(0);
    const junk = mkLs({ [`bubblion:checkout:v1:${U}`]: "{nope" });
    expect(() => adoptLegacyScope(U, S, scope, junk.ls)).not.toThrow();
    expect(junk.m.has(attemptStorageKey(scope))).toBe(false);
  });
});
