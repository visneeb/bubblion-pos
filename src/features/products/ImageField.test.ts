import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ActiveStoreProvider } from "@/shared/lib/activeStore";

const state = vi.hoisted(() => ({ online: true }));
vi.mock("@/shared/hooks/useOnline", () => ({ useOnline: () => state.online }));
vi.mock("@/shared/lib/env", () => ({
  env: { VITE_SUPABASE_URL: "http://api.test" },
}));
vi.mock("@/shared/lib/supabase", () => ({ supabase: {} }));

const { ImageField } = await import("./ImageField");
const { ProductImage } = await import("./ProductImage");

const owner = {
  kind: "product",
  id: "aaaaaaaa-0000-4000-8000-000000000001",
} as const;
const PATH = `products/${owner.id}/dddddddd-1111-4111-8111-111111111111.webp`;
const render = (props: Partial<Parameters<typeof ImageField>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(
      ActiveStoreProvider,
      { value: { storeId: "s1", name: "Store", role: "owner", storeCount: 1, archived: false } },
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(ImageField, { label: "Product photo", owner, ...props }),
      ),
    ),
  );

beforeEach(() => {
  state.online = true;
});

describe("ProductImage", () => {
  it("renders the public URL for a stored path", () => {
    const html = renderToStaticMarkup(
      createElement(ProductImage, { path: PATH, alt: "x" }),
    );
    expect(html).toContain(
      `src="http://api.test/storage/v1/object/public/product-images/${PATH}"`,
    );
    expect(html).toContain('loading="lazy"');
    expect(html).not.toContain("data-placeholder");
  });
  it("renders a placeholder in the same box when there is no image", () => {
    const withPhoto = renderToStaticMarkup(
      createElement(ProductImage, { path: PATH, className: "size-12" }),
    );
    const without = renderToStaticMarkup(
      createElement(ProductImage, { path: null, className: "size-12" }),
    );
    expect(without).toContain("data-placeholder");
    expect(without).not.toContain("<img");
    for (const html of [withPhoto, without])
      expect(html).toMatch(/aspect-square[^"]*size-12/);
  });
});

describe("ImageField (initial states)", () => {
  it("empty: offers Choose and nothing else, shows the placeholder", () => {
    const html = render();
    expect(html).toContain("Choose photo");
    expect(html).toContain("data-placeholder");
    expect(html).not.toContain("Remove");
    expect(html).not.toContain("Save photo");
  });
  it("saved: shows the photo with Replace and Remove", () => {
    const html = render({ savedPath: PATH });
    expect(html).toContain("<img");
    expect(html).toContain("Replace");
    expect(html).toContain("Remove");
  });
  it("a variant without its own image shows the inherited product image", () => {
    const html = render({
      owner: { kind: "variant", id: owner.id },
      inheritedPath: PATH,
      label: "Photo for A",
    });
    expect(html).toContain("Using the product photo");
    expect(html).toContain(PATH);
    expect(html).toContain("Choose photo");
    expect(html).not.toContain("Remove");
  });
  it("a variant with its own image shows that one, not the product image", () => {
    const own = PATH.replace("products/", "variants/").replace(
      "dddddddd",
      "eeeeeeee",
    );
    const html = render({
      owner: { kind: "variant", id: owner.id },
      savedPath: own,
      inheritedPath: PATH,
    });
    expect(html).toContain(own);
    expect(html).not.toContain("Using the product photo");
  });
  it("offline: choosing and removing are disabled", () => {
    state.online = false;
    const html = render({ savedPath: PATH });
    const buttons = html.match(/<button[^>]*>/g) ?? [];
    expect(buttons.length).toBeGreaterThanOrEqual(2);
    for (const b of buttons) expect(b).toContain("disabled");
  });
  it("deferred mode (create form) never offers an upload button", () => {
    const html = render({ owner: undefined });
    expect(html).toContain("Choose photo");
    expect(html).not.toContain("Save photo");
  });
  it("the file input accepts only JPEG, PNG and WebP", () => {
    expect(render()).toContain('accept="image/jpeg,image/png,image/webp"');
  });
});
