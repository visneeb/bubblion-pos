import { describe, expect, it } from "vitest";
import { MAX_STOCK, parseAdjust, stockAfter, type AdjustInput } from "./adjust";

const base: AdjustInput = {
  mode: "add",
  current: 10,
  quantity: "5",
  preset: "Received stock",
  note: "",
};

describe("stockAfter", () => {
  it("add, remove, set", () => {
    expect(stockAfter("add", 10, 5)).toBe(15);
    expect(stockAfter("remove", 10, 4)).toBe(6);
    expect(stockAfter("set", 10, 3)).toBe(3);
  });
});

describe("parseAdjust", () => {
  it("accepts a valid add and reports the resulting stock", () =>
    expect(parseAdjust(base)).toEqual({
      ok: true,
      quantity: 5,
      reason: "Received stock",
      after: 15,
    }));
  it("blocks a negative result", () => {
    const r = parseAdjust({ ...base, mode: "remove", quantity: "11" });
    expect(r).toEqual({
      ok: false,
      errors: { quantity: "Only 10 in stock. You can't remove 11." },
    });
  });
  it("allows removing exactly everything", () =>
    expect(parseAdjust({ ...base, mode: "remove", quantity: "10" }).ok).toBe(
      true,
    ));
  it("add and remove need at least 1, set allows 0", () => {
    expect(parseAdjust({ ...base, quantity: "0" }).ok).toBe(false);
    expect(parseAdjust({ ...base, mode: "remove", quantity: "0" }).ok).toBe(
      false,
    );
    expect(parseAdjust({ ...base, mode: "set", quantity: "0" })).toMatchObject({
      ok: true,
      after: 0,
    });
  });
  it("rejects fractions, negatives and text", () => {
    for (const q of ["1.5", "-1", "abc", "", " "])
      expect(parseAdjust({ ...base, quantity: q }).ok).toBe(false);
  });
  it("caps the result", () => {
    expect(
      parseAdjust({ ...base, mode: "set", quantity: String(MAX_STOCK) }).ok,
    ).toBe(true);
    expect(
      parseAdjust({ ...base, mode: "set", quantity: String(MAX_STOCK + 1) }).ok,
    ).toBe(false);
  });
  it('requires a reason; "Other" needs a description', () => {
    expect(parseAdjust({ ...base, preset: "" })).toEqual({
      ok: false,
      errors: { reason: "Pick a reason" },
    });
    expect(parseAdjust({ ...base, preset: "Other", note: "  " })).toEqual({
      ok: false,
      errors: { reason: "Describe the reason" },
    });
  });
  it("joins a preset and note, or uses the note alone for Other", () => {
    expect(parseAdjust({ ...base, note: " box 3 " })).toMatchObject({
      reason: "Received stock: box 3",
    });
    expect(
      parseAdjust({ ...base, preset: "Other", note: "gift to staff" }),
    ).toMatchObject({ reason: "gift to staff" });
  });
  it("reports quantity and reason errors together", () => {
    expect(parseAdjust({ ...base, quantity: "x", preset: "" })).toEqual({
      ok: false,
      errors: { quantity: "Enter a whole number", reason: "Pick a reason" },
    });
  });
});
