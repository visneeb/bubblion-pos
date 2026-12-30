import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/shared/lib/env", () => ({
  env: { VITE_SUPABASE_URL: "http://api.test" },
}));

vi.mock("@/shared/lib/supabase", () => ({ supabase: {} }));

const { ProductCard } = await import("./ProductCard");
type P = Parameters<typeof ProductCard>[0]["product"];

const variant = (over: Partial<P["variants"][number]> = {}) => ({
  id: "v1",
  name: "Chibi A",
  sku: "CS-STN-01",
  price_satang: 28000,
  stock: 6,
  is_active: true,
  image_path: null,
  ...over,
});
const product = (over: Partial<P> = {}): P => ({
  id: "p1",
  name: "Starlight Standee",
  description: null,
  is_active: true,
  category_id: null,
  image_path: null,
  category: null,
  variants: [variant()],
  ...over,
});
const render = (p: P) =>
  renderToStaticMarkup(
    createElement(MemoryRouter, null, createElement(ProductCard, { product: p })),
  );

describe("ProductCard", () => {
  it("shows name, sku, price, edit link and stock actions", () => {
    const html = render(product());
    expect(html).toContain("Starlight Standee");
    expect(html).toContain("CS-STN-01");
    expect(html).toContain("THB\u00A0280");
    expect(html).toContain("/stock/p1");
    expect(html).toContain("Adjust stock for Starlight Standee Chibi A");
    expect(html).toContain("Stock history for Starlight Standee Chibi A");
  });
  it("tags inactive products and variants, and shows the placeholder without a photo", () => {
    const html = render(
      product({ is_active: false, variants: [variant({ is_active: false })] }),
    );
    expect(html.match(/Inactive/g)?.length).toBe(2);
    expect(html).toContain("data-placeholder");
  });
  it("renders the photo (variant falls back to product image) when a path exists", () => {
    const html = render(product({ image_path: "products/p1/a.webp" }));
    expect(html).toContain("http://api.test");
    expect(html).toContain("Starlight Standee photo");
  });
  it("pluralises the variant count", () => {
    const html = render(
      product({ variants: [variant(), variant({ id: "v2", sku: "CS-STN-02" })] }),
    );
    expect(html).toMatch(/2(<!-- -->)? variants/);
  });
});
