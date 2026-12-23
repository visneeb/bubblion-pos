import { describe, expect, it } from "vitest";
import { parseCategoryName } from "./categoryName";

describe("parseCategoryName", () => {
  it("trims", () =>
    expect(parseCategoryName("  Pins ")).toEqual({ ok: true, value: "Pins" }));
  it("rejects blank", () =>
    expect(parseCategoryName("   ")).toEqual({
      ok: false,
      error: "Enter a name",
    }));
  it("rejects very long names", () =>
    expect(parseCategoryName("x".repeat(61)).ok).toBe(false));
});
