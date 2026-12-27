import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ActiveStoreProvider, type StoreRole } from "@/shared/lib/activeStore";

const state = vi.hoisted(() => ({ online: true }));
vi.mock("@/shared/hooks/useOnline", () => ({ useOnline: () => state.online }));
vi.mock("@/shared/ui/AppHeader", () => ({ AppHeader: () => null })); // browser-only (theme toggle), pulled in via the stores feature
vi.mock("@/shared/lib/supabase", () => ({ supabase: {} }));

const { QrSettings } = await import("./QrSettings");
const { SettingsMenuItem } = await import("./SettingsMenuItem");
const { SettingsPage } = await import("./SettingsPage");
const { qrSettingKey } = await import("./api/qr");
const STORE = "33333333-3333-4333-8333-333333333333";
const QR_SETTING_KEY = qrSettingKey(STORE);

const profile = (role: "owner" | "seller", is_active = true) => ({
  id: "u1",
  display_name: "Test",
  role,
  is_active,
});
const PATH = "promptpay/dddddddd-1111-4111-8111-111111111111.webp";

// The role that counts is the membership role in the active Store, not profile.role.
function render(
  el: ReturnType<typeof createElement>,
  seed?: (qc: QueryClient) => void,
  role: StoreRole = "owner",
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  seed?.(qc);
  return renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(
        ActiveStoreProvider,
        { value: { storeId: STORE, name: "Store", role, storeCount: 1, archived: false } },
        createElement(QueryClientProvider, { client: qc }, el),
      ),
    ),
  );
}
const qr = (seed?: (qc: QueryClient) => void) =>
  render(createElement(QrSettings), seed);

beforeEach(() => {
  state.online = true;
});

describe("owner / seller visibility", () => {
  it("shows the Settings menu entry to an active owner only", () => {
    expect(
      render(createElement(SettingsMenuItem, { profile: profile("owner") })),
    ).toContain('href="/settings"');
    expect(
      render(
        createElement(SettingsMenuItem, { profile: profile("seller") }),
        undefined,
        "seller",
      ),
    ).toBe("");
    // a legacy global owner who is only a seller in THIS Store gets no Settings entry
    expect(
      render(
        createElement(SettingsMenuItem, { profile: profile("owner") }),
        undefined,
        "seller",
      ),
    ).toBe("");
    // and a global seller who owns this Store does
    expect(
      render(
        createElement(SettingsMenuItem, { profile: profile("seller") }),
        undefined,
        "owner",
      ),
    ).toContain('href="/settings"');
    expect(
      render(
        createElement(SettingsMenuItem, { profile: profile("owner", false) }),
      ),
    ).toBe("");
  });
  it("renders the management page for an owner and nothing (a redirect) for a seller", () => {
    const owner = render(
      createElement(SettingsPage, { profile: profile("owner") }),
    );
    expect(owner).toContain("PromptPay QR");
    expect(owner).toContain("Settings");
    const seller = render(
      createElement(SettingsPage, { profile: profile("seller") }),
      undefined,
      "seller",
    );
    expect(seller).not.toContain("PromptPay QR");
    expect(seller).not.toContain("Upload QR");
  });
});

describe("QrSettings states", () => {
  it("loading: skeleton, no actions yet", () => {
    const html = qr();
    expect(html).toContain("animate-pulse");
    expect(html).not.toContain("Upload QR");
    expect(html).not.toContain("Remove QR");
  });
  it("empty: explains PromptPay is unavailable, offers Upload, no Remove", () => {
    const html = qr((qc) => qc.setQueryData(QR_SETTING_KEY, { path: null }));
    expect(html).toContain("No PromptPay QR yet");
    expect(html).toContain("Upload QR");
    expect(html).not.toContain("Remove QR");
  });
  it("configured: shows the signed URL (never a public one) with Replace and Remove", () => {
    const html = qr((qc) => {
      qc.setQueryData(QR_SETTING_KEY, { path: PATH });
      qc.setQueryData(
        [...QR_SETTING_KEY, "url", PATH],
        "https://signed.test/sign/store-assets/x?token=t",
      );
    });
    expect(html).toContain(
      'src="https://signed.test/sign/store-assets/x?token=t"',
    );
    expect(html).not.toContain("/object/public/");
    expect(html).toContain("Replace QR");
    expect(html).toContain("Remove QR");
    expect(html).toContain('accept="image/jpeg,image/webp"');
    expect(html).not.toContain("image/png");
  });
  it("invalid saved value: clear error, Replace stays available", () => {
    const html = qr((qc) =>
      qc.setQueryData(QR_SETTING_KEY, { path: "https://evil.test/qr.png" }),
    );
    expect(html).toContain("not a valid path");
    expect(html).toContain("Replace QR");
    expect(html).not.toContain("<img");
  });
  it("offline: notice shown and actions disabled", () => {
    state.online = false;
    const html = qr((qc) => qc.setQueryData(QR_SETTING_KEY, { path: PATH }));
    expect(html).toContain("Offline");
    expect(html).toMatch(
      /<button[^>]*disabled[^>]*>(?:(?!<\/button>).)*Replace QR/s,
    );
  });
});
