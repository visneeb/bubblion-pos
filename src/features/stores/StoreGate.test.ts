import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mem = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  },
});
vi.mock("@/shared/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/shared/ui/AppHeader", () => ({ AppHeader: () => null })); // browser-only (theme toggle)

const { StoreGate } = await import("./StoreGate");
const { myStoresKey } = await import("./api/useMyStores");
const { useActiveStore } = await import("@/shared/lib/activeStore");

const A = { store_id: "a", name: "Comic Square", role: "owner" };
const B = { store_id: "b", name: "Second Booth", role: "seller" };

function Probe() {
  const s = useActiveStore();
  return createElement(
    "p",
    null,
    `ACTIVE:${s.storeId}:${s.role}:${s.storeCount}`,
  );
}
function render(stores: unknown, blocked = false) {
  const qc = new QueryClient();
  if (stores !== undefined) qc.setQueryData(myStoresKey("u1"), stores);
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: qc },
      createElement(StoreGate, {
        userId: "u1",
        switchBlocked: blocked,
        switchAccount: createElement("button", null, "SWITCH-ACCOUNT"),
        children: createElement(Probe),
      }),
    ),
  );
}

beforeEach(() => mem.clear());

describe("StoreGate", () => {
  it("loading: nothing below the gate renders", () => {
    const html = render(undefined);
    expect(html).toContain("Loading your stores");
    expect(html).not.toContain("ACTIVE:");
  });
  it("no membership (or an inactive one: my_stores() returns nothing): blocked with a way out", () => {
    const html = render([]);
    expect(html).toContain("No store access");
    expect(html).toContain("SWITCH-ACCOUNT");
    expect(html).not.toContain("ACTIVE:");
  });
  it("one Store: used without asking, with its membership role", () => {
    expect(render([B])).toContain("ACTIVE:b:seller:1");
  });
  it("several Stores and no choice yet: asks, renders nothing below", () => {
    const html = render([A, B]);
    expect(html).toContain("Choose a store");
    expect(html).toContain("Comic Square");
    expect(html).toContain("Second Booth");
    expect(html).not.toContain("ACTIVE:");
  });
  it("several Stores and a remembered one that is really theirs: used", () => {
    mem.set("bubblion:active-store:v1:u1", "b");
    expect(render([A, B])).toContain("ACTIVE:b:seller:2");
  });
  it("a remembered Store id that is NOT one of their memberships is ignored (forged localStorage / revoked)", () => {
    mem.set("bubblion:active-store:v1:u1", "someone-elses-store");
    const html = render([A, B]);
    expect(html).toContain("Choose a store");
    expect(html).not.toContain("someone-elses-store");
    expect(html).not.toContain("ACTIVE:");
  });
  it("a remembered Store whose membership ended falls back to the only remaining Store", () => {
    mem.set("bubblion:active-store:v1:u1", "b");
    expect(render([A])).toContain("ACTIVE:a:owner:1");
  });
});
