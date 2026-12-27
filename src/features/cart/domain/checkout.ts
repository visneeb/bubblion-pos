import { z } from "zod";
import {
  parseBahtToSatang,
  satangSchema,
  type Satang,
} from "@/shared/lib/money";
import { MAX_QTY, type CartLine } from "./cart";

// Pure checkout rules. Nothing here prices a cart or validates stock: the server (preview_checkout /
// checkout) is the only authority. This file only shapes requests, parses responses, does cash
// arithmetic in integer satang, and classifies failures.

export type PaymentMethod = "cash" | "promptpay_qr";

// ---- request shape -------------------------------------------------------------------------------

export type CheckoutItem = { variant_id: string; quantity: number };

export function toCheckoutItems(lines: CartLine[]): CheckoutItem[] {
  return lines.map((l) => ({ variant_id: l.variantId, quantity: l.qty }));
}

const canonical = (items: CheckoutItem[]) =>
  JSON.stringify(
    [...items]
      .sort((a, b) => a.variant_id.localeCompare(b.variant_id))
      .map((i) => [i.variant_id, i.quantity]),
  );
/** Same variants and quantities, in any order. */
export const sameItems = (a: CheckoutItem[], b: CheckoutItem[]) =>
  canonical(a) === canonical(b);

// ---- server responses (RPCs return untyped Json, so parse at the boundary) -------------------------

export const PREVIEW_PROBLEMS = [
  "NOT_FOUND",
  "PRODUCT_INACTIVE",
  "OUT_OF_STOCK",
] as const;

// A NOT_FOUND line comes back from price_cart's left join with every catalog column null.
const previewLineSchema = z.object({
  variant_id: z.string(),
  product_name: z.string().nullable(),
  variant_name: z.string().nullable(),
  sku: z.string().nullable(),
  unit_price_satang: satangSchema.nullable(),
  quantity: z.number().int().positive(),
  line_total_satang: satangSchema.nullable(),
  stock: z.number().int().nullable(),
  problem: z.enum(PREVIEW_PROBLEMS).nullable(),
});
export const previewSchema = z.object({
  total_satang: satangSchema,
  lines: z.array(previewLineSchema),
});
export type Preview = z.infer<typeof previewSchema>;
export type PreviewLine = Preview["lines"][number];

/** Charging needs a non-empty cart priced by the server with no problem line. */
export const canCharge = (p: Preview) =>
  p.lines.length > 0 && p.lines.every((l) => l.problem === null);

export const checkoutResultSchema = z.object({
  order_id: z.guid(),
  order_no: z.number().int().positive(),
  total_satang: satangSchema,
  change_given_satang: satangSchema.nullable(),
  replayed: z.boolean(),
});
export type Receipt = z.infer<typeof checkoutResultSchema>;

// ---- cash ----------------------------------------------------------------------------------------

export type CashCheck =
  | { status: "empty" }
  | { status: "invalid" }
  | { status: "insufficient"; received: Satang; shortfall: Satang }
  | { status: "ok"; received: Satang; change: Satang };

/** Cash typed by the seller (baht text) against the server total (satang). */
export function checkCash(total: Satang, input: string): CashCheck {
  if (input.trim() === "") return { status: "empty" };
  const received = parseBahtToSatang(input);
  if (received === null) return { status: "invalid" };
  return received < total
    ? { status: "insufficient", received, shortfall: total - received }
    : { status: "ok", received, change: received - total };
}

/** The cash the seller may confirm for this preview, or null while anything blocks charging. */
export function chargeReady(
  preview: Preview | null,
  cashInput: string,
): { received: Satang; change: Satang } | null {
  if (!preview || !canCharge(preview)) return null;
  const c = checkCash(preview.total_satang, cashInput);
  return c.status === "ok" ? { received: c.received, change: c.change } : null;
}

const NOTES_BAHT = [20, 50, 100, 500, 1000];

/** Quick-tender amounts: the exact total, then the total rounded up to common notes (at most 4). */
export function suggestCash(total: Satang): Satang[] {
  const out = new Set<Satang>([total]);
  for (const note of NOTES_BAHT) {
    const unit = note * 100;
    out.add(Math.ceil(total / unit) * unit);
  }
  return [...out]
    .filter((v) => v >= total && v > 0)
    .sort((a, b) => a - b)
    .slice(0, 4);
}

// ---- PromptPay QR ----------------------------------------------------------------------------------

export type QrPath =
  | { kind: "missing" }
  | { kind: "invalid" }
  | { kind: "path"; path: string };

/**
 * settings.promptpay_qr_url holds an object path inside the private store-assets bucket (the column is
 * misnamed). Anything that looks like a URL or could escape the bucket is rejected, never fetched.
 */
export function qrPath(raw: string | null): QrPath {
  const p = raw?.trim() ?? "";
  if (p === "") return { kind: "missing" };
  const bad =
    p.length > 512 ||
    p.startsWith("/") ||
    p.includes("://") ||
    p.includes("\\") ||
    p.split("/").some((s) => s === ".." || s === "");
  return bad ? { kind: "invalid" } : { kind: "path", path: p };
}

export const QR_MISSING_MESSAGE =
  "PromptPay isn’t set up yet. Ask the owner to add the shop’s PromptPay QR, or take cash instead.";
export const QR_ERROR_MESSAGE =
  "Couldn’t load the PromptPay QR. Check your connection and try again, or take cash instead.";
export const QR_WARNING =
  "Not verified automatically. Check your banking app before confirming.";

// ---- idempotent attempt --------------------------------------------------------------------------

// Everything the server needs to repeat a request exactly. The server replays by client_request_id
// ALONE (it does not compare items, method or cash), so a retry must resend these unchanged and an
// attempt must never be reused after anything here changes.
// guid, not uuid: zod's uuid() enforces RFC version bits, which the seeded local ids (…00b1) lack; the server regex is just hex groups.
export const attemptSchema = z.object({
  key: z.guid(),
  // The Store the sale belongs to. A stored attempt is only ever resent to ITS Store (the server also
  // refuses a key that was used in another Store).
  storeId: z.guid(),
  items: z
    .array(
      z.object({
        variant_id: z.guid(),
        quantity: z.number().int().min(1).max(MAX_QTY),
      }),
    )
    .min(1),
  method: z.enum(["cash", "promptpay_qr"]),
  cashReceived: satangSchema,
  expectedTotal: satangSchema,
});
export type Attempt = z.infer<typeof attemptSchema>;

/**
 * A fresh attempt always gets a fresh key. Reuse only ever happens by resending a stored attempt
 * untouched, so a key can never meet a different payload.
 */
export function makeAttempt(
  args: {
    storeId: string;
    items: CheckoutItem[];
    method: PaymentMethod;
    /** Ignored (sent as 0) for PromptPay: the RPC only reads it for cash. */
    cashReceived: Satang;
    /** The server-previewed total the seller was shown. */
    expectedTotal: Satang;
  },
  key: string = crypto.randomUUID(),
): Attempt {
  return {
    ...args,
    key,
    cashReceived: args.method === "cash" ? args.cashReceived : 0,
  };
}

/**
 * Saved attempt from storage, or null for anything malformed or saved for another Store.
 * `storeId` is the Store of the scope being restored.
 */
export function parseStoredAttempt(
  raw: string | null,
  storeId: string,
): Attempt | null {
  if (raw === null) return null;
  try {
    const r = attemptSchema.safeParse(JSON.parse(raw));
    return r.success && r.data.storeId === storeId ? r.data : null;
  } catch {
    return null;
  }
}

// ---- errors --------------------------------------------------------------------------------------

export const CHECKOUT_CODES = [
  "VALIDATION",
  "NOT_FOUND",
  "PRODUCT_INACTIVE",
  "OUT_OF_STOCK",
  "PRICE_CHANGED",
  "INSUFFICIENT_CASH",
  "FORBIDDEN",
  "STORE_ARCHIVED",
  "ATTEMPT_DISCARDED",
  "ATTEMPT_UNREGISTERED",
  "ATTEMPT_LIMIT",
  "ATTEMPT_NOT_STARTED", // never sent by the server: the app's own answer when registering the key failed on the first send
] as const;
export type CheckoutErrorCode = (typeof CHECKOUT_CODES)[number];

export type Outcome =
  | { kind: "ok"; receipt: Receipt }
  | { kind: "rejected"; code: CheckoutErrorCode }
  // The request may or may not have committed. Only retrying with the same key can settle it.
  | { kind: "unknown" };

/**
 * Only the RPC's own stable codes (the exception message) are known to mean "rolled back". Anything
 * else is unknown, never "failed": no response, timeout, 408, 5xx, any 4xx we don't recognise (an
 * expired JWT is a 401, but a proxy's 4xx proves nothing), or a success body we can't parse.
 */
export function interpretResponse(res: {
  data: unknown;
  error: { message?: string } | null;
}): Outcome {
  if (res.error) {
    const msg = res.error.message?.trim();
    const code = CHECKOUT_CODES.find((c) => c === msg);
    return code ? { kind: "rejected", code } : { kind: "unknown" };
  }
  const r = checkoutResultSchema.safeParse(res.data);
  return r.success ? { kind: "ok", receipt: r.data } : { kind: "unknown" };
}

// checkout returns a known key's stored order before it prices anything, but only after the FORBIDDEN
// and header VALIDATION checks. So when retrying an unconfirmed attempt, only codes raised after that
// lookup prove no order exists; FORBIDDEN/VALIDATION prove nothing and leave it unconfirmed.
const PROVES_NO_ORDER = new Set<CheckoutErrorCode>([
  "NOT_FOUND",
  "PRODUCT_INACTIVE",
  "OUT_OF_STOCK",
  "PRICE_CHANGED",
  "INSUFFICIENT_CASH",
  // raised at the first write, after the replay lookup: an order that had already committed would have been returned instead
  "STORE_ARCHIVED",
  // the sale was closed by a server-side discard: it can never create an order
  "ATTEMPT_DISCARDED",
  // raised after the replay lookup / the existing-order check, before anything is written
  "ATTEMPT_UNREGISTERED",
  "ATTEMPT_LIMIT",
  "ATTEMPT_NOT_STARTED",
]);

/** Refusals raised by checkout itself AFTER the key was registered: the attempt is over, so its registration is closed best-effort. */
const CLOSES_REGISTRATION = new Set<CheckoutErrorCode>([
  "NOT_FOUND",
  "PRODUCT_INACTIVE",
  "OUT_OF_STOCK",
  "PRICE_CHANGED",
  "INSUFFICIENT_CASH",
]);
export const closesRegistration = (code: CheckoutErrorCode) => CLOSES_REGISTRATION.has(code);
export const provesNoOrder = (code: CheckoutErrorCode) =>
  PROVES_NO_ORDER.has(code);

type Info = { message: string; refresh: boolean };
const INFO: Record<CheckoutErrorCode, Info> = {
  VALIDATION: {
    message: "The order couldn’t be processed. Review the items and try again.",
    refresh: false,
  },
  NOT_FOUND: {
    message:
      "An item is no longer in the catalog. Remove it from the cart and review the order.",
    refresh: true,
  },
  PRODUCT_INACTIVE: {
    message:
      "An item is no longer for sale. Remove it from the cart and review the order.",
    refresh: true,
  },
  OUT_OF_STOCK: {
    message:
      "There isn’t enough stock for an item. Lower the quantity or remove it, then review the order.",
    refresh: true,
  },
  PRICE_CHANGED: {
    message:
      "A price changed since you reviewed this order. Check the new total before charging.",
    refresh: true,
  },
  INSUFFICIENT_CASH: {
    message:
      "The cash received is less than the total. Enter the full amount received.",
    refresh: false,
  },
  FORBIDDEN: {
    message:
      "This account can’t make sales in this store. Switch store or account. The cart is kept.",
    refresh: false,
  },
  STORE_ARCHIVED: {
    message:
      "This store is archived, so it can’t make sales. An owner can unarchive it. The cart is kept.",
    refresh: false,
  },
  ATTEMPT_UNREGISTERED: {
    message:
      "This sale was not started on the server, so nothing was charged. Review the cart and start a new sale.",
    refresh: false,
  },
  ATTEMPT_LIMIT: {
    message:
      "Too many unfinished sales are open for this account. Finish or discard an unconfirmed sale (on any device), then try again. The cart is kept.",
    refresh: false,
  },
  ATTEMPT_NOT_STARTED: {
    message:
      "Couldn’t start the sale. Check your connection and try again. Nothing was charged and the cart is kept.",
    refresh: false,
  },
  ATTEMPT_DISCARDED: {
    message:
      "This sale was discarded earlier and can never be completed. Nothing was charged. Review the cart and start a new sale.",
    refresh: false,
  },
};

export const errorMessage = (code: CheckoutErrorCode) => INFO[code].message;
/** Stock/price/availability errors: reload the catalog and re-run the preview before another attempt. */
export const needsRefresh = (code: CheckoutErrorCode) => INFO[code].refresh;

export const STORAGE_MESSAGE =
  "This device couldn’t save the sale, so it was not sent and nothing was charged. Free up browser storage or leave private browsing, then try again.";

export const UNCONFIRMED_MESSAGE =
  "We couldn’t confirm whether this sale went through. Check again to find out; it will not charge twice. If your session expired, sign in again first: the sale is kept.";
