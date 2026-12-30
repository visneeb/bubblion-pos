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
vi.mock("@/shared/hooks/useOnline", () => ({ useOnline: () => true })); // browser-only
vi.mock("@/shared/ui/AppHeader", () => ({ AppHeader: () => null })); // browser-only (theme toggle)

const { StoreGate } = await import("./StoreGate");
const { myStoresKey } = await import("./api/useMyStores");
const { useActiveStore } = await import("@/shared/lib/activeStore");

const A = { store_id: "a", name: "Comic Square", role: "owner" as const, is_active: true };
const B = { store_id: "b", name: "Second Booth", role: "seller" as const, is_active: true };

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
    expect(html).toContain("Create store"); // a new account can open its own store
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
  it("an archived Store is shown read-only: banner, still the active Store, Owner gets Unarchive, Seller does not", () => {
    const owner = render([{ ...A, is_active: false }]);
    expect(owner).toContain("ACTIVE:a:owner:1");
    expect(owner).toContain("is archived");
    expect(owner).toContain("Unarchive");
    const seller = render([{ ...B, is_active: false }]);
    expect(seller).toContain("is archived");
    expect(seller).toContain("An owner can unarchive it");
    expect(seller).not.toContain(">Unarchive<");
  });
  it("an active Store has no archive banner", () => {
    expect(render([A])).not.toContain("is archived");
  });
  it("a remembered Store whose membership ended falls back to the only remaining Store", () => {
    mem.set("bubblion:active-store:v1:u1", "b");
    expect(render([A])).toContain("ACTIVE:a:owner:1");
  });
});

// The real `select` handler, called the way the account menu calls it. There is no DOM runtime in this project
// (vitest runs in node), so React state/remount can't be observed: what IS asserted is everything the handler
// does to the outside world (persisted choice, cache removal, return value). The remount itself is structural:
// <ActiveStoreProvider key={active.storeId}>.
const { useStoreSwitcher } = await import("./switcherContext");
const { catalogKey } = await import("@/shared/lib/catalogKeys");

const SA = { ...A, store_id: "store-aaaa" }; // ids that are not substrings of the query-key words ("catalog")
const SB = { ...B, store_id: "store-bbbb" };

describe("StoreGate select handler", () => {
  function setup(stores: unknown, blocked = false) {
    const qc = new QueryClient();
    qc.setQueryData(myStoresKey("u1"), stores);
    const box: { sw: ReturnType<typeof useStoreSwitcher> } = { sw: null };
    function Grab() {
      box.sw = useStoreSwitcher();
      return null;
    }
    renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(StoreGate, {
          userId: "u1",
          switchBlocked: blocked,
          switchAccount: null,
          children: createElement(Grab),
        }),
      ),
    );
    const sw = box.sw;
    if (!sw) throw new Error("switcher not provided");
    return { qc, sw };
  }
  const seed = (qc: QueryClient) => {
    qc.setQueryData(catalogKey("store-aaaa"), ["A-data"]);
    qc.setQueryData(catalogKey("store-bbbb"), ["B-data"]);
    qc.setQueryData(["categories", "store-aaaa"], ["A-cats"]);
  };

  beforeEach(() => mem.clear());

  it("switching persists the choice and drops ONLY the previous Store's cache (account-level data survives)", () => {
    mem.set("bubblion:active-store:v1:u1", "store-aaaa");
    const { qc, sw } = setup([SA, SB]);
    seed(qc);
    expect(sw.select("store-bbbb")).toBe(true);
    expect(mem.get("bubblion:active-store:v1:u1")).toBe("store-bbbb");
    expect(qc.getQueryData(catalogKey("store-aaaa"))).toBeUndefined();
    expect(qc.getQueryData(["categories", "store-aaaa"])).toBeUndefined();
    expect(qc.getQueryData(catalogKey("store-bbbb"))).toEqual(["B-data"]);
    expect(qc.getQueryData(myStoresKey("u1"))).toEqual([SA, SB]);
  });

  it("refused while a sale is in progress: nothing persisted, nothing cleared", () => {
    mem.set("bubblion:active-store:v1:u1", "store-aaaa");
    const { qc, sw } = setup([SA, SB], true);
    seed(qc);
    expect(sw.blocked).toBe(true);
    expect(sw.select("store-bbbb")).toBe(false);
    expect(mem.get("bubblion:active-store:v1:u1")).toBe("store-aaaa");
    expect(qc.getQueryData(catalogKey("store-aaaa"))).toEqual(["A-data"]);
  });

  it("a Store that is not in my_stores() (revoked / forged) is refused without side effects", () => {
    mem.set("bubblion:active-store:v1:u1", "store-aaaa");
    const { qc, sw } = setup([SA, SB]);
    seed(qc);
    expect(sw.select("someone-elses-store")).toBe(false);
    expect(mem.get("bubblion:active-store:v1:u1")).toBe("store-aaaa");
    expect(qc.getQueryData(catalogKey("store-aaaa"))).toEqual(["A-data"]);
  });

  it("selecting the current Store is a no-op that keeps its cache", () => {
    mem.set("bubblion:active-store:v1:u1", "store-aaaa");
    const { qc, sw } = setup([SA, SB]);
    seed(qc);
    expect(sw.select("store-aaaa")).toBe(true);
    expect(qc.getQueryData(catalogKey("store-aaaa"))).toEqual(["A-data"]);
  });

  it("with no Store access there is no switcher at all", () => {
    expect(render([])).not.toContain("ACTIVE:");
  });
});

// ---- membership revoked during a sale -------------------------------------------------------------------------
// UI logic only (what the gate shows and refuses). That a revoked member's WRITES are refused is a DATABASE property,
// covered by pgTAP 13 (checkout / adjust_stock / preview_checkout -> FORBIDDEN, my_stores() empty) and, for a retry
// with the same key, by the order of checks in checkout (membership before the replay lookup).
const { holdDuringSale } = await import("./domain/stores");
const { initialPhase, storeSwitchBlocked, transition } = await import(
  "@/features/cart/domain/checkoutMachine"
);

type Attempt = Parameters<typeof initialPhase>[0] & object;
const attempt = { key: "k" } as unknown as Attempt; // the machine never looks inside it
const phases = {
  idle: { name: "reviewing" as const },
  submitting: transition(
    { name: "reviewing" },
    { type: "SUBMIT", attempt, online: true },
  ),
  awaitingQr: transition({ name: "reviewing" }, { type: "START_QR" }),
  lostConnection: transition(
    transition({ name: "reviewing" }, { type: "SUBMIT", attempt, online: true }),
    { type: "UNKNOWN" },
  ),
  retryingSameKey: transition(
    transition(
      transition({ name: "reviewing" }, { type: "SUBMIT", attempt, online: true }),
      { type: "UNKNOWN" },
    ),
    { type: "RETRY", online: true },
  ),
};

describe("holdDuringSale: membership revoked mid-sale", () => {
  const stillThere = [SB]; // SA's membership is gone after the refresh
  const hold = (phase: { name: string }, shown = SA) =>
    holdDuringSale(
      stillThere,
      SB, // what a plain re-resolve would pick: the only remaining Store
      shown,
      storeSwitchBlocked(phase as Parameters<typeof storeSwitchBlocked>[0]),
    );

  it("idle session: the Store simply changes (nothing to protect)", () => {
    expect(hold(phases.idle)).toEqual({ store: SB, revoked: false });
  });
  for (const name of [
    "submitting",
    "awaitingQr",
    "lostConnection",
    "retryingSameKey",
  ] as const)
    it(`${name}: the revoked Store is kept and flagged, not swapped for another`, () => {
      expect(phases[name].name).not.toBe("reviewing");
      expect(hold(phases[name])).toEqual({ store: SA, revoked: true });
    });
  it("a list refresh that still contains the Store changes nothing while the sale is unresolved", () => {
    const r = holdDuringSale([SA, SB], SB, SA, true);
    expect(r).toEqual({ store: SA, revoked: false });
  });
  it("once the sale is safely resolved (unblocked) the Store re-resolves", () => {
    expect(holdDuringSale([SB], SB, SA, false)).toEqual({
      store: SB,
      revoked: false,
    });
    expect(holdDuringSale([], null, SA, false)).toEqual({
      store: null,
      revoked: false,
    }); // no access at all -> the gate's "No store access" card
  });
  it("manual switching stays refused for every unresolved phase, even to a valid Store", () => {
    for (const name of ["submitting", "awaitingQr", "lostConnection", "retryingSameKey"] as const)
      expect(storeSwitchBlocked(phases[name])).toBe(true);
    expect(storeSwitchBlocked(phases.idle)).toBe(false);
  });
});
