import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StockBadge } from "./StockBadge";

const html = (stock: number) =>
  renderToStaticMarkup(createElement(StockBadge, { stock }));

describe("StockBadge", () => {
  it("in stock uses the success container", () => {
    expect(html(10)).toContain("bg-success-container");
    expect(html(10)).toContain("10 in stock");
  });
  it("low stock uses the warning container (boundary 3)", () => {
    expect(html(3)).toContain("bg-warning-container");
    expect(html(3)).toContain("Low: 3 left");
    expect(html(4)).toContain("bg-success-container");
  });
  it("sold out is the solid error pill, not a tint", () => {
    for (const n of [0, -1]) {
      expect(html(n)).toContain("bg-destructive text-destructive-foreground");
      expect(html(n)).not.toContain("container");
      expect(html(n)).toContain("Out of stock");
    }
  });
});
