import { describe, expect, it } from "vitest";
import {
  decideSwitch,
  parseMyStores,
  parseStoreName,
  resolveActiveStore,
  toActiveStore,
} from "./stores";

const A = { store_id: "a", name: "A", role: "owner" as const, is_active: true };
const B = { store_id: "b", name: "B", role: "seller" as const, is_active: true };

describe("resolveActiveStore", () => {
  it("no membership: nothing to use", () => {
    expect(resolveActiveStore([], null)).toBeNull();
    expect(resolveActiveStore([], "a")).toBeNull();
  });
  it("one Store is used without asking", () => {
    expect(resolveActiveStore([A], null)).toEqual(A);
  });
  it("several Stores need a choice", () => {
    expect(resolveActiveStore([A, B], null)).toBeNull();
  });
  it("a remembered Store is used only if it is in the list", () => {
    expect(resolveActiveStore([A, B], "b")).toEqual(B);
    expect(resolveActiveStore([A, B], "evil")).toBeNull();
  });
  it("a remembered Store that is no longer a membership falls back (inactive membership)", () => {
    expect(resolveActiveStore([A], "b")).toEqual(A);
  });
});

describe("decideSwitch", () => {
  it("refuses while a sale is in progress, even to a valid Store", () => {
    expect(decideSwitch([A, B], "a", "b", true)).toBe("blocked");
  });
  it("refuses a Store that is not one of the user's (forged or revoked)", () => {
    expect(decideSwitch([A, B], "a", "evil", false)).toBe("unknown_store");
    expect(decideSwitch([], null, "a", false)).toBe("unknown_store");
  });
  it("switches to another own Store; same Store is a no-op", () => {
    expect(decideSwitch([A, B], "a", "b", false)).toBe("switch");
    expect(decideSwitch([A, B], "a", "a", false)).toBe("same");
    expect(decideSwitch([A, B], null, "b", false)).toBe("switch");
  });
});

describe("parseMyStores", () => {
  it("accepts the RPC shape", () => {
    expect(parseMyStores([A, B])).toEqual([A, B]);
  });
  it("rejects an unknown role instead of guessing", () => {
    expect(() => parseMyStores([{ ...A, role: "admin" }])).toThrow();
  });
  it("maps to the context shape", () => {
    expect(toActiveStore(B, 2)).toEqual({
      storeId: "b",
      name: "B",
      role: "seller",
      storeCount: 2,
      archived: false,
    });
  });
});

describe("parseStoreName", () => {
  it("trims, and refuses blank or over 80 characters", () => {
    expect(parseStoreName("  Booth C-08 ")).toEqual({ ok: true, value: "Booth C-08" });
    expect(parseStoreName("   ").ok).toBe(false);
    expect(parseStoreName("x".repeat(80)).ok).toBe(true);
    expect(parseStoreName("x".repeat(81)).ok).toBe(false);
  });
});
