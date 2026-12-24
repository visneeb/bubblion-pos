import { z } from "zod";
import type { Satang } from "@/shared/lib/money";

// The cart stores only ids and quantities. Prices and stock are always read from the latest
// catalog, and the server (checkout RPC) re-prices everything: nothing here is authoritative.
export const MAX_QTY = 99;

export type CartLine = { variantId: string; qty: number };

// Structural subset of the products feature's catalog types (domain stays free of cross-feature imports).
export type CartVariant = {
  id: string;
  name: string;
  sku: string;
  price_satang: Satang;
  stock: number;
  is_active: boolean;
  image_path: string | null;
};
export type CartProduct = {
  id: string;
  name: string;
  is_active: boolean;
  image_path: string | null;
  variants: CartVariant[];
};

const clamp = (qty: number) => Math.min(MAX_QTY, Math.max(0, Math.floor(qty)));

export function addLine(
  lines: CartLine[],
  variantId: string,
  qty = 1,
): CartLine[] {
  const existing = lines.find((l) => l.variantId === variantId);
  if (!existing) {
    const q = clamp(qty);
    return q > 0 ? [...lines, { variantId, qty: q }] : lines;
  }
  return setQty(lines, variantId, existing.qty + qty);
}

// qty <= 0 (or NaN) removes the line.
export function setQty(
  lines: CartLine[],
  variantId: string,
  qty: number,
): CartLine[] {
  const q = Number.isFinite(qty) ? clamp(qty) : 0;
  return q === 0
    ? lines.filter((l) => l.variantId !== variantId)
    : lines.map((l) => (l.variantId === variantId ? { ...l, qty: q } : l));
}

export function removeLine(lines: CartLine[], variantId: string): CartLine[] {
  return lines.filter((l) => l.variantId !== variantId);
}

export type LineProblem =
  | "missing"
  | "inactive"
  | "out_of_stock"
  | "insufficient";

export type ResolvedLine = {
  variantId: string;
  qty: number;
  product: CartProduct | null;
  variant: CartVariant | null;
  unitPrice: Satang;
  lineTotal: Satang;
  problem: LineProblem | null;
};

export type ResolvedCart = {
  lines: ResolvedLine[];
  /** Display only. Sum of lines without a blocking problem; the server total decides. */
  total: Satang;
  itemCount: number;
  hasProblems: boolean;
};

export function resolveCart(
  lines: CartLine[],
  catalog: CartProduct[],
): ResolvedCart {
  const byVariant = new Map<
    string,
    { product: CartProduct; variant: CartVariant }
  >();
  for (const product of catalog)
    for (const variant of product.variants)
      byVariant.set(variant.id, { product, variant });

  const resolved = lines.map((l): ResolvedLine => {
    const hit = byVariant.get(l.variantId);
    if (!hit)
      return {
        ...l,
        product: null,
        variant: null,
        unitPrice: 0,
        lineTotal: 0,
        problem: "missing",
      };
    const { product, variant } = hit;
    const unitPrice = variant.price_satang;
    const problem: LineProblem | null =
      !product.is_active || !variant.is_active
        ? "inactive"
        : variant.stock <= 0
          ? "out_of_stock"
          : l.qty > variant.stock
            ? "insufficient"
            : null;
    return {
      ...l,
      product,
      variant,
      unitPrice,
      lineTotal: unitPrice * l.qty,
      problem,
    };
  });

  return {
    lines: resolved,
    total: resolved.reduce(
      (sum, l) => (l.problem ? sum : sum + l.lineTotal),
      0,
    ),
    itemCount: resolved.reduce((n, l) => n + l.qty, 0),
    hasProblems: resolved.some((l) => l.problem !== null),
  };
}

const linesSchema = z.array(
  z.object({
    variantId: z.string().min(1),
    qty: z.number().int().min(1).max(MAX_QTY),
  }),
);

// Storage is untrusted (old versions, hand edits): anything malformed becomes an empty cart.
export function parseStoredLines(raw: string | null): CartLine[] {
  if (!raw) return [];
  try {
    const parsed = linesSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}
