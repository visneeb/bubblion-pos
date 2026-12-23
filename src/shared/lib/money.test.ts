import { describe, expect, it } from "vitest";
import { formatBaht, parseBahtToSatang, satangToBahtInput } from "./money";

describe("formatBaht", () => {
  it("formats whole and fractional baht", () => {
    expect(formatBaht(125000)).toBe("THB\u00A01,250");
    expect(formatBaht(8550)).toBe("THB\u00A085.5");
    expect(formatBaht(0)).toBe("THB\u00A00");
  });
  it("rejects negative or non-integer satang", () => {
    expect(() => formatBaht(-1)).toThrow();
    expect(() => formatBaht(1.5)).toThrow();
  });
});

describe("parseBahtToSatang", () => {
  it("parses without float error", () => {
    expect(parseBahtToSatang("85")).toBe(8500);
    expect(parseBahtToSatang("85.5")).toBe(8550);
    expect(parseBahtToSatang("1,250.05")).toBe(125005);
    expect(parseBahtToSatang("0.1")).toBe(10);
  });
  it("returns null for invalid input", () => {
    for (const bad of ["", "abc", "-5", "1.234", "1."])
      expect(parseBahtToSatang(bad)).toBeNull();
  });
});

describe("satangToBahtInput", () => {
  it.each([
    [28000, "280"],
    [28050, "280.50"],
    [28005, "280.05"],
    [5, "0.05"],
    [0, "0"],
  ])("%i -> %s and back", (satang, text) => {
    expect(satangToBahtInput(satang)).toBe(text);
    expect(parseBahtToSatang(text)).toBe(satang);
  });
});
