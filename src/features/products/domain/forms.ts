import { z } from 'zod'
import { parseBahtToSatang, type Satang } from '@/shared/lib/money'

// UI normalises SKUs to upper case; the database enforces case-insensitive uniqueness regardless.
export const normalizeSku = (s: string): string => s.trim().toUpperCase()

const priceField = z
  .string()
  .trim()
  .min(1, 'Enter a price')
  .transform((v, ctx): Satang => {
    const satang = parseBahtToSatang(v)
    if (satang === null) {
      ctx.addIssue({ code: 'custom', message: 'Enter a price like 280 or 280.50' })
      return z.NEVER
    }
    return satang
  })

const stockField = z
  .string()
  .trim()
  .regex(/^\d{1,9}$/, 'Enter a whole number, 0 or more')
  .transform(Number)

const nameField = z.string().trim().min(1, 'Enter a name').max(80, 'Keep it under 80 characters')
const skuField = z.string().transform(normalizeSku).pipe(z.string().min(1, 'Enter a SKU').max(40, 'Keep it under 40 characters'))

/** Fields every variant has, new or existing. Stock is not here: it changes only through adjustments. */
export const variantFieldsSchema = z.object({ name: nameField, sku: skuField, price: priceField })
export const newVariantSchema = variantFieldsSchema.extend({ stock: stockField })
export const productFieldsSchema = z.object({
  name: z.string().trim().min(1, 'Enter a product name').max(120, 'Keep it under 120 characters'),
  description: z.string().trim().max(500, 'Keep it under 500 characters'),
  categoryId: z.string(),
})

export type FieldErrors = Record<string, string>
export type Parsed<T> = { ok: true; value: T } | { ok: false; errors: FieldErrors }

export function parseForm<S extends z.ZodType>(schema: S, input: unknown): Parsed<z.output<S>> {
  const r = schema.safeParse(input)
  if (r.success) return { ok: true, value: r.data }
  const errors: FieldErrors = {}
  for (const issue of r.error.issues) {
    const key = String(issue.path[0] ?? 'form')
    errors[key] ??= issue.message
  }
  return { ok: false, errors }
}

/** Indexes (after the first) whose SKU repeats an earlier one, ignoring case and padding. */
export function duplicateSkuIndexes(skus: readonly string[]): Set<number> {
  const seen = new Set<string>()
  const dupes = new Set<number>()
  skus.forEach((s, i) => {
    const k = normalizeSku(s)
    if (k === '') return
    if (seen.has(k)) dupes.add(i)
    seen.add(k)
  })
  return dupes
}

export type NewVariant = z.output<typeof newVariantSchema>
export type NewProduct = z.output<typeof productFieldsSchema>

/** Argument object for the create_product RPC (the Store is explicit; the database re-checks membership). */
export function buildCreateProductArgs(storeId: string, product: NewProduct, variants: readonly NewVariant[]) {
  return {
    p_store_id: storeId,
    p_product: {
      name: product.name,
      ...(product.description ? { description: product.description } : {}),
      ...(product.categoryId ? { category_id: product.categoryId } : {}),
    },
    p_variants: variants.map((v) => ({ name: v.name, sku: v.sku, price_satang: v.price, stock: v.stock })),
  }
}
