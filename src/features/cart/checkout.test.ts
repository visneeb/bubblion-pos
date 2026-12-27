import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { makeAttempt, type Preview, type Receipt } from "./domain/checkout";
import type { Phase } from "./domain/checkoutMachine";

vi.mock("@/shared/lib/env", () => ({
  env: { VITE_SUPABASE_URL: "http://api.test" },
}));

const { CheckoutView } = await import("./CheckoutView");

const V1 = "00000000-0000-0000-0000-0000000000b1";
const line = {
  variant_id: V1,
  product_name: "Starlight Pin",
  variant_name: "Chibi A",
  sku: "CS-PIN-01",
  unit_price_satang: 8500,
  quantity: 2,
  line_total_satang: 17000,
  stock: 20,
  problem: null,
};
const good: Preview = { total_satang: 17000, lines: [line] };
const bad: Preview = {
  total_satang: 0,
  lines: [
    { ...line, problem: "OUT_OF_STOCK", stock: 1, line_total_satang: 17000 },
  ],
};
const attempt = makeAttempt(
  {
    storeId: "33333333-3333-4333-8333-333333333333",
    items: [{ variant_id: V1, quantity: 2 }],
    method: "cash",
    cashReceived: 20000,
    expectedTotal: 17000,
  },
  "11111111-1111-4111-8111-111111111111",
);
const receipt: Receipt = {
  order_id: "22222222-2222-4222-8222-222222222222",
  order_no: 12,
  total_satang: 17000,
  change_given_satang: 3000,
  replayed: false,
};

const view = (over: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    createElement(CheckoutView, {
      phase: { name: "reviewing" } as Phase,
      preview: { status: "ready", preview: good },
      online: true,
      cash: "",
      onCash: () => {},
      onConfirm: () => {},
      onRetry: () => {},
      onReload: () => {},
      onBackToCart: () => {},
      onNewSale: () => {},
      method: "cash",
      onMethod: () => {},
      qr: { status: "loading" },
      qrImage: "loading",
      acknowledged: false,
      onAcknowledge: () => {},
      onImageStatus: () => {},
      onReloadQr: () => {},
      ...over,
    } as never),
  );
const qrBtnDisabled = (html: string) =>
  /<button[^>]*disabled=""[^>]*>(Payment received|Recording sale…)<\/button>/.test(
    html,
  );
const confirmDisabled = (html: string) =>
  /<button[^>]*disabled=""[^>]*>(Complete cash sale|Recording sale…)<\/button>/.test(
    html,
  );

describe("CheckoutView: cash", () => {
  it("shows the SERVER total and lines, quick amounts, and a disabled confirm until cash is entered", () => {
    const html = view();
    expect(html).toContain("THB\u00A0170");
    expect(html).toContain("Starlight Pin");
    expect(html).toContain("Exact");
    expect(html).toContain("Enter the cash received.");
    expect(confirmDisabled(html)).toBe(true);
  });
  it("exact cash: change THB 0, confirm enabled", () => {
    const html = view({ cash: "170" });
    expect(html).toContain("Change due");
    expect(confirmDisabled(html)).toBe(false);
  });
  it("excess cash shows change in THB", () => {
    const html = view({ cash: "200" });
    expect(html).toContain("THB\u00A030");
    expect(confirmDisabled(html)).toBe(false);
  });
  it("insufficient cash shows the shortfall and disables confirm", () => {
    const html = view({ cash: "169.99" });
    expect(html).toContain("Short by");
    expect(html).toContain("THB\u00A00.01");
    expect(confirmDisabled(html)).toBe(true);
  });
  it("invalid input is explained and disables confirm", () => {
    const html = view({ cash: "abc" });
    expect(html).toContain("Enter an amount like");
    expect(confirmDisabled(html)).toBe(true);
  });
  it("offline: confirm disabled with a reconnect message", () => {
    const html = view({ cash: "200", online: false });
    expect(html).toContain("Offline. Reconnect to complete the sale.");
    expect(confirmDisabled(html)).toBe(true);
  });
  it("preview problems block payment and explain, with a way back to the cart", () => {
    const html = view({
      preview: { status: "ready", preview: bad },
      cash: "999",
    });
    expect(html).toContain("Only 1 left");
    expect(html).toContain("Back to cart");
    expect(html).not.toContain("Cash received (THB)");
  });
  it("preview loading and error states", () => {
    expect(view({ preview: { status: "loading" } })).toContain(
      'aria-busy="true"',
    );
    const err = view({
      preview: { status: "error", message: "Couldn’t load the order total." },
    });
    expect(err).toContain("Couldn’t load the order total.");
    expect(err).toContain("Try again");
  });
  it("submitting: confirm disabled and relabelled, input locked", () => {
    const html = view({
      phase: { name: "submitting", attempt, retry: false },
      cash: "200",
    });
    expect(html).toContain("Recording sale…");
    expect(confirmDisabled(html)).toBe(true);
  });
  it.each([
    ["INSUFFICIENT_CASH", "less than the total"],
    ["PRICE_CHANGED", "price changed"],
    ["OUT_OF_STOCK", "enough stock"],
    ["PRODUCT_INACTIVE", "no longer for sale"],
    ["NOT_FOUND", "no longer in the catalog"],
    ["VALIDATION", "couldn’t be processed"],
    ["FORBIDDEN", "can’t make sales"],
  ])("failed %s shows its message", (code, text) => {
    const html = view({ phase: { name: "failed", code } });
    expect(html).toContain(text);
    expect(html).toContain('role="alert"');
  });
  it("stock/price failures say the order was refreshed and nothing was charged", () => {
    expect(
      view({ phase: { name: "failed", code: "PRICE_CHANGED" } }),
    ).toContain("Nothing was charged");
  });
  it("unconfirmed: explains, shows the original attempt and reference, never offers to edit", () => {
    const html = view({ phase: { name: "unconfirmed", attempt } });
    expect(html).toContain("Sale not confirmed");
    expect(html).toContain("THB\u00A0200");
    expect(html).toContain(attempt.key);
    expect(html).toContain("Check again");
    expect(html).not.toContain("Cash received (THB)");
    expect(html).not.toMatch(/cancel|abandon/i);
    // the only way out without a server answer is the guarded discard (read-back first, explicit confirmation)
    expect(html).toContain("Discard this sale");
  });
  it("unconfirmed offline: Check again disabled", () => {
    expect(
      view({ phase: { name: "unconfirmed", attempt }, online: false }),
    ).toMatch(/<button[^>]*disabled=""[^>]*>Check again<\/button>/);
  });
  it("completed shows the server's order, cash received and change", () => {
    const html = view({ phase: { name: "completed", receipt } });
    expect(html).toContain("Order #");
    expect(html).toContain("12");
    expect(html).toContain("THB\u00A0200");
    expect(html).toContain("THB\u00A030");
    expect(html).not.toContain("already been recorded");
  });
  it("replayed: says the original order is shown", () => {
    const html = view({
      phase: {
        name: "completed",
        receipt: { ...receipt, replayed: true, order_no: 7 },
      },
    });
    expect(html).toContain("already been recorded");
    expect(html).toContain("Nothing was charged twice");
  });
});

describe("CheckoutView: storage failure", () => {
  it("shows a clear recoverable error and keeps the form usable", () => {
    const html = view({ cash: "200", storageError: true });
    expect(html).toContain("couldn’t save the sale");
    expect(html).toContain("not sent and nothing was charged");
    expect(html).toContain("try again");
    expect(html).toContain("Complete cash sale");
    expect(confirmDisabled(html)).toBe(false);
  });
  it("is absent normally", () =>
    expect(view({ cash: "200" })).not.toContain("couldn’t save the sale"));
});

describe("CheckoutView: PromptPay", () => {
  const ready = { status: "ready", url: "https://signed.test/qr.png?token=t" };
  const qrView = (over: Record<string, unknown> = {}) =>
    view({
      method: "promptpay_qr",
      qr: ready,
      qrImage: "ok",
      acknowledged: true,
      ...over,
    });

  it("shows the QR, the SERVER total, and the not-verified warning", () => {
    const html = qrView({ acknowledged: false });
    expect(html).toContain('src="https://signed.test/qr.png?token=t"');
    expect(html).toContain("THB\u00A0170");
    expect(html).toContain(
      "Not verified automatically. Check your banking app before confirming.",
    );
    expect(html).not.toContain("Cash received (THB)");
  });
  it("requires explicit confirmation: button disabled until the banking-app box is ticked", () => {
    expect(qrBtnDisabled(qrView({ acknowledged: false }))).toBe(true);
    expect(qrBtnDisabled(qrView())).toBe(false);
  });
  it("the checkbox cannot be ticked until the QR image has actually loaded", () => {
    expect(qrView({ qrImage: "loading", acknowledged: false })).toMatch(
      /<input[^>]*disabled=""/,
    );
    expect(qrBtnDisabled(qrView({ qrImage: "loading" }))).toBe(true);
    expect(qrView({ qrImage: "ok", acknowledged: false })).not.toMatch(
      /<input[^>]*disabled=""/,
    );
  });
  it("offline or submitting disables confirmation", () => {
    expect(qrBtnDisabled(qrView({ online: false }))).toBe(true);
    expect(qrView({ online: false })).toContain(
      "Offline. Reconnect to complete the sale.",
    );
    expect(
      qrBtnDisabled(
        qrView({ phase: { name: "submitting", attempt, retry: false } }),
      ),
    ).toBe(true);
  });
  it("QR path missing: actionable message, no QR, no confirm button, never a placeholder QR", () => {
    const html = qrView({ qr: { status: "missing" } });
    expect(html).toContain("PromptPay isn’t set up yet");
    expect(html).toContain("take cash instead");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("Payment received");
  });
  it("invalid QR setting", () => {
    const html = qrView({ qr: { status: "invalid" } });
    expect(html).toContain("isn’t valid");
    expect(html).not.toContain("Payment received");
  });
  it("signed URL failure: error with Try again, no confirm button", () => {
    const html = qrView({ qr: { status: "error" } });
    expect(html).toContain("Couldn’t load the PromptPay QR");
    expect(html).toContain("Try again");
    expect(html).not.toContain("Payment received");
  });
  it("loading the QR link shows a busy skeleton and no confirm button", () => {
    const html = qrView({ qr: { status: "loading" } });
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain("Payment received");
  });
  it("preview problems still block PromptPay", () => {
    const html = qrView({ preview: { status: "ready", preview: bad } });
    expect(html).toContain("Back to cart");
    expect(html).not.toContain("<img");
  });
  it("a failed QR sale shows the error and keeps the QR step", () => {
    const html = qrView({
      phase: { name: "failed", code: "OUT_OF_STOCK" },
      acknowledged: false,
    });
    expect(html).toContain("enough stock");
    expect(html).toContain("<img");
    expect(qrBtnDisabled(html)).toBe(true);
  });
  it("unconfirmed PromptPay: says PromptPay, no cash row", () => {
    const qrAttempt = makeAttempt({
      storeId: "33333333-3333-4333-8333-333333333333",
      items: [{ variant_id: V1, quantity: 2 }],
      method: "promptpay_qr",
      cashReceived: 5,
      expectedTotal: 17000,
    });
    expect(qrAttempt.cashReceived).toBe(0);
    const html = view({ phase: { name: "unconfirmed", attempt: qrAttempt } });
    expect(html).toContain("PromptPay QR");
    expect(html).not.toContain("Cash received");
  });
  it("completed PromptPay shows the server order without cash lines", () => {
    const html = view({
      phase: {
        name: "completed",
        receipt: { ...receipt, change_given_satang: null },
      },
    });
    expect(html).toContain("PromptPay QR (confirmed by seller)");
    expect(html).not.toContain("Change due");
    expect(html).not.toContain("Cash received");
  });
  it("method switch is offered with Cash and PromptPay QR", () => {
    const html = view();
    expect(html).toContain("Payment method");
    expect(html).toContain("PromptPay QR");
  });
});
