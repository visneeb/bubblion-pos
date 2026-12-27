import { describe, expect, it } from "vitest";
import {
  canCharge,
  checkCash,
  checkoutResultSchema,
  interpretResponse,
  CHECKOUT_CODES,
  errorMessage,
  makeAttempt,
  needsRefresh,
  provesNoOrder,
  qrPath,
  parseStoredAttempt,
  previewSchema,
  sameItems,
  suggestCash,
  toCheckoutItems,
} from "./checkout";

const V1 = "00000000-0000-0000-0000-0000000000b1";
const STORE = "33333333-3333-4333-8333-333333333333";
const OTHER_STORE = "44444444-4444-4444-8444-444444444444";
const V2 = "00000000-0000-0000-0000-0000000000b2";
const KEY = "11111111-1111-4111-8111-111111111111";

describe("cash", () => {
  it("exact amount: ok, no change", () =>
    expect(checkCash(8500, "85")).toEqual({
      status: "ok",
      received: 8500,
      change: 0,
    }));
  it("excess: change in integer satang", () =>
    expect(checkCash(8550, "100")).toEqual({
      status: "ok",
      received: 10000,
      change: 1450,
    }));
  it("insufficient reports the shortfall", () =>
    expect(checkCash(8500, "84.99")).toEqual({
      status: "insufficient",
      received: 8499,
      shortfall: 1,
    }));
  it("no float drift (0.1 + 0.2 style amounts)", () =>
    expect(checkCash(30, "0.30")).toEqual({
      status: "ok",
      received: 30,
      change: 0,
    }));
  it("empty and invalid input", () => {
    expect(checkCash(100, "  ")).toEqual({ status: "empty" });
    for (const bad of ["abc", "-5", "1.234", "1e3", "5."])
      expect(checkCash(100, bad)).toEqual({ status: "invalid" });
  });
  it("thousands separators", () =>
    expect(checkCash(100000, "1,250")).toEqual({
      status: "ok",
      received: 125000,
      change: 25000,
    }));
  it("quick tender: exact first, rounded up, unique, >= total, max 4", () => {
    expect(suggestCash(8500)).toEqual([8500, 10000, 50000, 100000]);
    expect(suggestCash(10000)).toEqual([10000, 50000, 100000]);
    for (const t of [1, 2999, 123456]) {
      const s = suggestCash(t);
      expect(s.length).toBeLessThanOrEqual(4);
      expect(s.every((v) => v >= t && Number.isInteger(v))).toBe(true);
    }
  });
});

describe("items and attempts", () => {
  it("maps cart lines to RPC items", () =>
    expect(toCheckoutItems([{ variantId: V1, qty: 2 }])).toEqual([
      { variant_id: V1, quantity: 2 },
    ]));
  it("sameItems ignores order, not quantity", () => {
    const a = [
      { variant_id: V1, quantity: 1 },
      { variant_id: V2, quantity: 2 },
    ];
    expect(sameItems(a, [...a].reverse())).toBe(true);
    expect(
      sameItems(a, [
        { variant_id: V1, quantity: 1 },
        { variant_id: V2, quantity: 3 },
      ]),
    ).toBe(false);
  });
  it("PromptPay attempts always send cash 0; cash keeps the typed amount", () => {
    const base = {
      storeId: STORE,
      items: [{ variant_id: V1, quantity: 1 }],
      expectedTotal: 8500,
    };
    expect(
      makeAttempt({ ...base, method: "promptpay_qr", cashReceived: 99999 })
        .cashReceived,
    ).toBe(0);
    expect(
      makeAttempt({ ...base, method: "cash", cashReceived: 10000 })
        .cashReceived,
    ).toBe(10000);
  });
  it("round-trips through storage; junk becomes null", () => {
    const a = makeAttempt(
      {
        storeId: STORE,
        items: [{ variant_id: V1, quantity: 1 }],
        method: "cash",
        cashReceived: 10000,
        expectedTotal: 8500,
      },
      KEY,
    );
    expect(parseStoredAttempt(JSON.stringify(a), STORE)).toEqual(a);
    for (const bad of [
      null,
      "",
      "{",
      "[]",
      JSON.stringify({ ...a, key: "nope" }),
      JSON.stringify({ ...a, items: [] }),
      JSON.stringify({ ...a, expectedTotal: -1 }),
      JSON.stringify({ ...a, method: "card" }),
      JSON.stringify({ ...a, storeId: undefined }), // pre-M6 attempt: no Store
    ])
      expect(parseStoredAttempt(bad, STORE)).toBeNull();
  });
});

describe("attempts are bound to their Store", () => {
  const a = makeAttempt({
    storeId: STORE,
    items: [{ variant_id: V1, quantity: 1 }],
    method: "cash",
    cashReceived: 10000,
    expectedTotal: 8500,
  });
  it("is restored only for the Store it was made in", () => {
    expect(parseStoredAttempt(JSON.stringify(a), STORE)).toEqual(a);
    expect(parseStoredAttempt(JSON.stringify(a), OTHER_STORE)).toBeNull();
  });
});

describe("server responses", () => {
  const line = {
    variant_id: V1,
    product_name: "Pin",
    variant_name: "A",
    sku: "S",
    unit_price_satang: 8500,
    quantity: 1,
    line_total_satang: 8500,
    stock: 5,
    problem: null,
  };
  it("parses a good preview and allows charging", () => {
    const p = previewSchema.parse({ total_satang: 8500, lines: [line] });
    expect(canCharge(p)).toBe(true);
  });
  it("parses a NOT_FOUND line with null catalog columns and blocks charging", () => {
    const p = previewSchema.parse({
      total_satang: 0,
      lines: [
        {
          variant_id: V2,
          product_name: null,
          variant_name: null,
          sku: null,
          unit_price_satang: null,
          quantity: 1,
          line_total_satang: null,
          stock: null,
          problem: "NOT_FOUND",
        },
      ],
    });
    expect(canCharge(p)).toBe(false);
  });
  it("any problem line, or an empty preview, blocks charging", () => {
    expect(
      canCharge(
        previewSchema.parse({
          total_satang: 0,
          lines: [{ ...line, problem: "OUT_OF_STOCK" }],
        }),
      ),
    ).toBe(false);
    expect(canCharge(previewSchema.parse({ total_satang: 0, lines: [] }))).toBe(
      false,
    );
  });
  it("rejects malformed previews and results", () => {
    expect(
      previewSchema.safeParse({ total_satang: -1, lines: [] }).success,
    ).toBe(false);
    expect(
      previewSchema.safeParse({ total_satang: 1.5, lines: [] }).success,
    ).toBe(false);
    expect(checkoutResultSchema.safeParse({}).success).toBe(false);
  });
  it("parses cash and PromptPay results (change null for QR)", () => {
    const r = {
      order_id: KEY,
      order_no: 7,
      total_satang: 8500,
      change_given_satang: null,
      replayed: false,
    };
    expect(checkoutResultSchema.parse(r).change_given_satang).toBeNull();
    expect(
      checkoutResultSchema.parse({
        ...r,
        change_given_satang: 1500,
        replayed: true,
      }).replayed,
    ).toBe(true);
  });
});

describe("interpreting the checkout response", () => {
  const ok = {
    order_id: KEY,
    order_no: 7,
    total_satang: 8500,
    change_given_satang: 1500,
    replayed: false,
  };
  it("a valid body is ok, with replayed passed through", () => {
    expect(interpretResponse({ data: ok, error: null })).toEqual({
      kind: "ok",
      receipt: ok,
    });
    expect(
      interpretResponse({ data: { ...ok, replayed: true }, error: null }),
    ).toMatchObject({ kind: "ok", receipt: { replayed: true } });
  });
  it.each(CHECKOUT_CODES)(
    "%s is a recognised rejection with a seller message",
    (code) => {
      expect(
        interpretResponse({ data: null, error: { message: code } }),
      ).toEqual({ kind: "rejected", code });
      expect(errorMessage(code).length).toBeGreaterThan(10);
    },
  );
  it("stock, price and availability errors require a refresh; cash and auth ones do not", () => {
    for (const c of [
      "NOT_FOUND",
      "PRODUCT_INACTIVE",
      "OUT_OF_STOCK",
      "PRICE_CHANGED",
    ] as const)
      expect(needsRefresh(c)).toBe(true);
    for (const c of ["VALIDATION", "INSUFFICIENT_CASH", "FORBIDDEN"] as const)
      expect(needsRefresh(c)).toBe(false);
  });
  it("unrecognised errors are unknown, including 4xx-looking ones (expired JWT, proxy errors)", () => {
    for (const message of [
      "TypeError: Failed to fetch",
      "JWT expired",
      "permission denied for function checkout",
      "Bad Gateway",
      "",
      "ALREADY_CANCELLED",
      "price_changed",
    ])
      expect(interpretResponse({ data: null, error: { message } })).toEqual({
        kind: "unknown",
      });
    expect(interpretResponse({ data: null, error: {} })).toEqual({
      kind: "unknown",
    });
  });
  it("a success body we cannot parse is unknown: the order may exist", () => {
    for (const data of [
      null,
      {},
      "ok",
      { ...ok, order_no: "7" },
      { ...ok, total_satang: -1 },
    ])
      expect(interpretResponse({ data, error: null })).toEqual({
        kind: "unknown",
      });
  });
  it("only codes raised after the replay lookup prove no order", () => {
    for (const c of [
      "NOT_FOUND",
      "PRODUCT_INACTIVE",
      "OUT_OF_STOCK",
      "PRICE_CHANGED",
      "INSUFFICIENT_CASH",
    ] as const)
      expect(provesNoOrder(c)).toBe(true);
    for (const c of ["FORBIDDEN", "VALIDATION"] as const)
      expect(provesNoOrder(c)).toBe(false);
  });
});

describe("attempt keys", () => {
  const base = {
    storeId: STORE,
    items: [{ variant_id: V1, quantity: 1 }],
    method: "cash" as const,
    cashReceived: 10000,
    expectedTotal: 8500,
  };
  it("every fresh attempt has its own key, including an identical payload", () => {
    expect(makeAttempt(base).key).not.toBe(makeAttempt(base).key);
  });
  it("changing any field (items, quantity, method, cash, total) is a new attempt with a new key", () => {
    const variants = [
      { ...base, items: [{ variant_id: V2, quantity: 1 }] },
      { ...base, items: [{ variant_id: V1, quantity: 2 }] },
      { ...base, method: "promptpay_qr" as const },
      { ...base, cashReceived: 20000 },
      { ...base, expectedTotal: 9000 },
    ];
    const keys = new Set([
      makeAttempt(base).key,
      ...variants.map((v) => makeAttempt(v).key),
    ]);
    expect(keys.size).toBe(variants.length + 1);
  });
  it("keys are valid guids and survive storage", () => {
    const a = makeAttempt(base);
    expect(parseStoredAttempt(JSON.stringify(a), STORE)).toEqual(a);
  });
});

describe("qrPath", () => {
  it("empty or missing is missing", () => {
    for (const v of [null, "", "   "])
      expect(qrPath(v)).toEqual({ kind: "missing" });
  });
  it("a plain object path is accepted (trimmed)", () => {
    expect(qrPath(" promptpay/qr.png ")).toEqual({
      kind: "path",
      path: "promptpay/qr.png",
    });
    expect(qrPath("qr.webp")).toEqual({ kind: "path", path: "qr.webp" });
  });
  it("URLs, absolute paths, traversal and empty segments are invalid, never fetched", () => {
    for (const v of [
      "https://evil.test/qr.png",
      "http://x/y",
      "/qr.png",
      "../qr.png",
      "a/../b.png",
      "a//b.png",
      "a\\b.png",
      "x".repeat(600),
    ])
      expect(qrPath(v)).toEqual({ kind: "invalid" });
  });
});
