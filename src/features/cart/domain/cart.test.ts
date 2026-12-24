import { describe, expect, it } from "vitest";
import {
  MAX_QTY,
  addLine,
  parseStoredLines,
  removeLine,
  resolveCart,
  setQty,
  type CartProduct,
  type CartVariant,
} from "./cart";

const v = (over: Partial<CartVariant> = {}): CartVariant => ({
  id: "v1",
  name: "Default",
  sku: "SKU-1",
  price_satang: 10000,
  stock: 5,
  is_active: true,
  image_path: null,
  ...over,
});
const p = (over: Partial<CartProduct> = {}): CartProduct => ({
  id: "p1",
  name: "Starlight Pin",
  is_active: true,
  image_path: null,
  variants: [v()],
  ...over,
});

describe("cart lines", () => {
  it("adds a new line and merges repeats", () => {
    const once = addLine([], "v1");
    expect(once).toEqual([{ variantId: "v1", qty: 1 }]);
    expect(addLine(once, "v1", 2)).toEqual([{ variantId: "v1", qty: 3 }]);
  });
  it("clamps to MAX_QTY and ignores non-positive adds", () => {
    expect(addLine([], "v1", 500)).toEqual([{ variantId: "v1", qty: MAX_QTY }]);
    expect(addLine([], "v1", 0)).toEqual([]);
  });
  it("setQty updates, and 0 / negative / NaN remove the line", () => {
    const lines = [{ variantId: "v1", qty: 2 }];
    expect(setQty(lines, "v1", 4)).toEqual([{ variantId: "v1", qty: 4 }]);
    expect(setQty(lines, "v1", 0)).toEqual([]);
    expect(setQty(lines, "v1", -1)).toEqual([]);
    expect(setQty(lines, "v1", Number.NaN)).toEqual([]);
  });
  it("removeLine drops only that variant and never mutates the input", () => {
    const lines = [
      { variantId: "a", qty: 1 },
      { variantId: "b", qty: 1 },
    ];
    expect(removeLine(lines, "a")).toEqual([{ variantId: "b", qty: 1 }]);
    expect(lines).toHaveLength(2);
  });
});

describe("resolveCart", () => {
  it("prices from the catalog and totals ok lines", () => {
    const r = resolveCart([{ variantId: "v1", qty: 3 }], [p()]);
    expect(r.total).toBe(30000);
    expect(r.itemCount).toBe(3);
    expect(r.hasProblems).toBe(false);
  });
  it("flags missing, inactive, sold-out and over-stock lines and keeps them out of the total", () => {
    const catalog = [
      p({
        variants: [
          v({ id: "ok" }),
          v({ id: "off", is_active: false }),
          v({ id: "zero", stock: 0 }),
          v({ id: "few", stock: 2 }),
        ],
      }),
    ];
    const r = resolveCart(
      [
        { variantId: "ok", qty: 1 },
        { variantId: "off", qty: 1 },
        { variantId: "zero", qty: 1 },
        { variantId: "few", qty: 3 },
        { variantId: "gone", qty: 1 },
      ],
      catalog,
    );
    expect(r.lines.map((l) => l.problem)).toEqual([
      null,
      "inactive",
      "out_of_stock",
      "insufficient",
      "missing",
    ]);
    expect(r.total).toBe(10000);
    expect(r.hasProblems).toBe(true);
  });
  it("treats an inactive product as inactive even if its variant is active", () => {
    const r = resolveCart(
      [{ variantId: "v1", qty: 1 }],
      [p({ is_active: false })],
    );
    expect(r.lines[0]?.problem).toBe("inactive");
  });
});

describe("parseStoredLines", () => {
  it("round-trips valid data", () => {
    expect(
      parseStoredLines(JSON.stringify([{ variantId: "a", qty: 2 }])),
    ).toEqual([{ variantId: "a", qty: 2 }]);
  });
  it("returns an empty cart for null, junk, or invalid quantities", () => {
    expect(parseStoredLines(null)).toEqual([]);
    expect(parseStoredLines("{nope")).toEqual([]);
    expect(
      parseStoredLines(JSON.stringify([{ variantId: "a", qty: 0 }])),
    ).toEqual([]);
    expect(
      parseStoredLines(JSON.stringify([{ variantId: "a", qty: 1000 }])),
    ).toEqual([]);
  });
});
