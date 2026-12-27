import { beforeEach, describe, expect, it } from "vitest";
import { useCartStore } from "./store";

// Vitest runs in node: a tiny in-memory localStorage stands in for the browser's.
const mem = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  },
});

const s = () => useCartStore.getState();

beforeEach(() => {
  mem.clear();
  s().bind(null);
});

describe("cart store", () => {
  it("ignores mutations while unbound", () => {
    s().add("v1");
    expect(s().lines).toEqual([]);
    expect(mem.size).toBe(0);
  });

  it("persists per user and restores on re-bind", () => {
    s().bind("alice");
    s().add("v1", 2);
    s().bind(null);
    expect(s().lines).toEqual([]);
    s().bind("alice");
    expect(s().lines).toEqual([{ variantId: "v1", qty: 2 }]);
  });

  it("never leaks lines between accounts, even when switching rapidly", () => {
    s().bind("alice");
    s().add("a-item");
    s().bind("bob");
    expect(s().lines).toEqual([]);
    s().add("b-item");
    s().bind("alice");
    s().bind("bob");
    s().bind("alice");
    expect(s().lines).toEqual([{ variantId: "a-item", qty: 1 }]);
    expect(mem.get("bubblion:cart:v1:bob")).toContain("b-item");
    expect(mem.get("bubblion:cart:v1:alice")).not.toContain("b-item");
  });

  it("ignores every mutation while locked (sale in flight or unconfirmed); bind unlocks", () => {
    s().bind("alice");
    s().add("v1");
    s().setLocked(true);
    s().add("v2");
    s().setQty("v1", 5);
    s().remove("v1");
    s().clear();
    expect(s().lines).toEqual([{ variantId: "v1", qty: 1 }]);
    expect(mem.get("bubblion:cart:v1:alice")).toContain("v1");
    s().bind("bob");
    expect(s().locked).toBe(false);
  });

  it("clear empties the cart and its storage entry", () => {
    s().bind("alice");
    s().add("v1");
    s().clear();
    expect(s().lines).toEqual([]);
    expect(mem.has("bubblion:cart:v1:alice")).toBe(false);
  });
});

describe("cart per Store", () => {
  it("the same user has a separate cart in each Store", () => {
    s().bind("alice:storeA");
    s().add("a-item");
    s().bind("alice:storeB");
    expect(s().lines).toEqual([]);
    s().add("b-item");
    s().bind("alice:storeA");
    expect(s().lines.map((l) => l.variantId)).toEqual(["a-item"]);
    expect(mem.get("bubblion:cart:v1:alice:storeB")).toContain("b-item");
    expect(mem.get("bubblion:cart:v1:alice:storeA")).not.toContain("b-item");
  });
});
