import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CatalogProduct } from "@/features/products";
import { ActiveStoreProvider } from "@/shared/lib/activeStore";
import { resolveCart } from "./domain/cart";

const q = vi.hoisted(() => ({
  state: {
    isPending: false,
    isError: false,
    data: [] as unknown[],
    error: null as unknown,
    refetch: () => {},
  },
}));
vi.mock("@/features/products", async () => {
  const real = await vi.importActual<
    typeof import("@/features/products/domain/catalog")
  >("@/features/products/domain/catalog");
  const { createElement: h } = await import("react");
  return {
    ...real,
    useCatalog: () => q.state,
    effectiveImagePath: () => null,
    ProductImage: () => h("div", { "data-placeholder": true }),
  };
});
vi.mock("./CheckoutDialog", () => ({ CheckoutDialog: () => null })); // covered in checkout.test.ts
const net = vi.hoisted(() => ({ online: true }));
vi.mock("@/shared/hooks/useOnline", () => ({ useOnline: () => net.online }));
vi.mock("@/shared/lib/env", () => ({
  env: { VITE_SUPABASE_URL: "http://api.test" },
}));

const { RegisterPage } = await import("./RegisterPage");
const { ProductTile } = await import("./ProductTile");
const { CartPanel } = await import("./CartPanel");
const { useCartStore } = await import("./store");

const v = (over = {}) => ({
  id: "v1",
  name: "Default",
  sku: "SKU-1",
  price_satang: 18000,
  stock: 5,
  is_active: true,
  image_path: null,
  ...over,
});
const p = (over: Partial<CatalogProduct> = {}): CatalogProduct => ({
  id: "p1",
  name: "Witch Cat Pin",
  description: null,
  is_active: true,
  category_id: null,
  image_path: null,
  category: null,
  variants: [v()],
  ...over,
});
const page = () =>
  renderToStaticMarkup(
    createElement(
      ActiveStoreProvider,
      { value: { storeId: "s1", name: "Store 1", role: "seller", storeCount: 1, archived: false } },
      createElement(RegisterPage, { userId: "u1" }),
    ),
  );

beforeEach(() => {
  q.state = {
    isPending: false,
    isError: false,
    data: [],
    error: null,
    refetch: () => {},
  };
  useCartStore.getState().bind(null);
  net.online = true;
});

describe("RegisterPage states", () => {
  it("loading", () => {
    q.state.isPending = true;
    expect(page()).toContain('aria-busy="true"');
  });
  it("error offers a retry", () => {
    q.state.isError = true;
    q.state.error = new Error("boom");
    const html = page();
    expect(html).toContain('role="alert"');
    expect(html).toContain("Try again");
  });
  it("empty catalog", () => {
    expect(page()).toContain("Nothing to sell yet");
  });
  it("hides inactive products and variants", () => {
    q.state.data = [
      p(),
      p({ id: "p2", name: "Hidden Zine", is_active: false }),
      p({
        id: "p3",
        name: "No Variant Zine",
        variants: [v({ is_active: false })],
      }),
    ];
    const html = page();
    expect(html).toContain("Witch Cat Pin");
    expect(html).not.toContain("Hidden Zine");
    expect(html).not.toContain("No Variant Zine");
  });
});

describe("offline", () => {
  it("says browsing and the cart work but checkout does not, and shows nothing online", () => {
    q.state.data = [p()];
    expect(page()).not.toContain("Offline");
    net.online = false;
    const html = page();
    expect(html).toContain("browse and edit the cart");
    expect(html).toContain("check out until the connection is back");
    expect(html).not.toContain("Changes are disabled");
    expect(html).toContain("Witch Cat Pin");
  });
});

describe("ProductTile", () => {
  const tile = (product: CatalogProduct, inCart = 0) =>
    renderToStaticMarkup(
      createElement(ProductTile, {
        product,
        inCart: () => inCart,
        onAdd: () => {},
      }),
    );
  it("is enabled for stocked items and disabled when sold out or capped by the cart", () => {
    expect(tile(p())).not.toContain("disabled");
    expect(tile(p({ variants: [v({ stock: 0 })] }))).toContain("disabled");
    expect(tile(p({ variants: [v({ stock: 2 })] }), 2)).toContain("disabled");
  });
  it("labels multi-variant products", () => {
    expect(tile(p({ variants: [v(), v({ id: "v2" })] }))).toContain("variants");
  });
});

describe("CartPanel", () => {
  const panel = (
    lines: { variantId: string; qty: number }[],
    catalog: CatalogProduct[],
    extra: Record<string, unknown> = {},
  ) =>
    renderToStaticMarkup(
      createElement(CartPanel, {
        cart: resolveCart(lines, catalog),
        onSetQty: () => {},
        onRemove: () => {},
        onClear: () => {},
        ...extra,
      }),
    );
  it("empty state", () => {
    expect(panel([], [])).toContain("cart is empty");
  });
  it("shows total and flags unavailable lines", () => {
    const html = panel(
      [
        { variantId: "v1", qty: 2 },
        { variantId: "gone", qty: 1 },
      ],
      [p()],
    );
    expect(html).toContain("THB\u00A0360");
    expect(html).toContain("No longer available");
    expect(html).toContain("Remove unavailable");
  });
  it("Checkout button appears with onCharge; blocked reason disables it", () => {
    const l = [{ variantId: "v1", qty: 1 }];
    expect(panel(l, [p()])).not.toContain("Checkout");
    expect(panel(l, [p()], { onCharge: () => {} })).toMatch(
      /<button[^>]*class="[^"]*"[^>]*>Checkout<\/button>/,
    );
    const blocked = panel(l, [p()], {
      onCharge: () => {},
      chargeBlocked: "Offline. Reconnect to check out.",
    });
    expect(blocked).toMatch(/<button[^>]*disabled=""[^>]*>Checkout<\/button>/);
    expect(blocked).toContain("Offline. Reconnect to check out.");
  });
  it("locked: controls disabled, no Checkout, explains why and offers Check sale", () => {
    const html = panel([{ variantId: "v1", qty: 2 }], [p()], {
      locked: true,
      onCharge: () => {},
      onResolve: () => {},
    });
    expect(html).toContain("cart is locked");
    expect(html).toContain("Check sale");
    expect(html).not.toContain(">Checkout<");
    expect(html).toMatch(
      /aria-label="Increase [^"]*"[^>]*disabled|disabled=""[^>]*aria-label="Increase/,
    );
    expect(html).toMatch(/disabled=""[^>]*>Clear cart<|>Clear cart<\/button>/);
  });
});
