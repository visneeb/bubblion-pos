import { describe, expect, it } from 'vitest'
import { variantStockAlerts, categoryOptions, filterProducts, formatPriceRange, statusCounts, summarizeProduct, type CatalogProduct, type CatalogVariant } from './catalog'

const v = (over: Partial<CatalogVariant> = {}): CatalogVariant => ({ id: 'v', name: 'Default', sku: 'SKU-1', price_satang: 10000, stock: 5, is_active: true, image_path: null, ...over })
const p = (over: Partial<CatalogProduct> = {}): CatalogProduct => ({
  id: 'p', name: 'Starlight Pin', description: null, is_active: true, category_id: null, image_path: null, category: null, variants: [v()], ...over,
})

describe('summarizeProduct', () => {
  it('sums stock and spans prices over active variants only', () => {
    const s = summarizeProduct([
      v({ stock: 20, price_satang: 18000 }),
      v({ stock: 2, price_satang: 35000 }),
      v({ stock: 99, price_satang: 100, is_active: false }),
    ])
    expect(s).toEqual({ activeVariantCount: 2, totalStock: 22, minPrice: 18000, maxPrice: 35000 })
  })
  it('has no price or stock when nothing is active', () => {
    expect(summarizeProduct([v({ is_active: false, stock: 9 })])).toEqual({ activeVariantCount: 0, totalStock: 0, minPrice: null, maxPrice: null })
    expect(summarizeProduct([])).toEqual({ activeVariantCount: 0, totalStock: 0, minPrice: null, maxPrice: null })
  })
  it('a single price is not a range', () => {
    expect(formatPriceRange(summarizeProduct([v({ price_satang: 28000 }), v({ price_satang: 28000 })]))).toBe('THB\u00A0280')
  })
  it('formats a range and the empty case', () => {
    expect(formatPriceRange(summarizeProduct([v({ price_satang: 9000 }), v({ price_satang: 35000 })]))).toBe('THB\u00A090 – THB\u00A0350')
    expect(formatPriceRange(summarizeProduct([]))).toBe('No active variants')
  })
})

describe('filterProducts', () => {
  const none = { query: '', categoryId: '', status: 'all' as const }
  const low = p({ id: 'low', name: 'Zine', variants: [v({ sku: 'CS-ZIN-04', stock: 2 })] })
  const out = p({ id: 'out', name: 'Sticker', variants: [v({ sku: 'CS-STK-02', stock: 0 })] })
  const ok = p({ id: 'ok', name: 'Tote', category_id: 'c1', variants: [v({ sku: 'CS-TOT-01', stock: 11 })] })
  const off = p({ id: 'off', name: 'Retired', is_active: false, variants: [v({ stock: 0, is_active: false })] })
  const all = [low, out, ok, off]

  it('no filters returns everything, inactive included', () => expect(filterProducts(all, none)).toHaveLength(4))
  it('searches name, SKU and variant name case-insensitively', () => {
    expect(filterProducts(all, { ...none, query: 'tote' }).map((x) => x.id)).toEqual(['ok'])
    expect(filterProducts(all, { ...none, query: 'cs-zin' }).map((x) => x.id)).toEqual(['low'])
    expect(filterProducts([p({ variants: [v({ name: 'Chibi A' })] })], { ...none, query: 'chibi' })).toHaveLength(1)
  })
  it('matches an inactive variant SKU too', () => {
    expect(filterProducts([p({ variants: [v({ sku: 'OLD-1', is_active: false }), v({ sku: 'NEW-1' })] })], { ...none, query: 'old-1' })).toHaveLength(1)
  })
  it('filters by category', () => expect(filterProducts(all, { ...none, categoryId: 'c1' }).map((x) => x.id)).toEqual(['ok']))
  it('low and out apply to active products when an active variant is low / out', () => {
    expect(filterProducts(all, { ...none, status: 'low' }).map((x) => x.id)).toEqual(['low'])
    expect(filterProducts(all, { ...none, status: 'out' }).map((x) => x.id)).toEqual(['out'])
  })
  it('a sold-out active variant makes its product match "out" even when the total is high', () => {
    const multi = p({ id: 'm', variants: [v({ stock: 0 }), v({ stock: 14 })] })
    expect(filterProducts([multi], { ...none, status: 'out' })).toHaveLength(1)
    const offVariant = p({ id: 'n', variants: [v({ stock: 0, is_active: false }), v({ stock: 14 })] })
    expect(filterProducts([offVariant], { ...none, status: 'out' })).toHaveLength(0) // inactive variants are ignored
    const lowVariant = p({ id: 'l', variants: [v({ stock: 2 }), v({ stock: 20 })] })
    expect(filterProducts([lowVariant], { ...none, status: 'low' })).toHaveLength(1)
  })
  it('inactive filter shows only inactive products', () => expect(filterProducts(all, { ...none, status: 'inactive' }).map((x) => x.id)).toEqual(['off']))
  it('counts per chip follow search and category but not the chip', () => {
    expect(statusCounts(all, { query: '', categoryId: '' })).toEqual({ all: 4, low: 1, out: 1, inactive: 1 })
    expect(statusCounts(all, { query: 'zin', categoryId: '' })).toEqual({ all: 1, low: 1, out: 0, inactive: 0 })
  })
})

describe('categoryOptions', () => {
  const cats = [
    { id: 'a', name: 'Pins', is_active: true },
    { id: 'b', name: 'Old', is_active: false },
    { id: 'c', name: 'Zines', is_active: true },
  ]
  it('offers only active categories for a new product', () => expect(categoryOptions(cats, null).map((c) => c.id)).toEqual(['a', 'c']))
  it("keeps a product's own inactive category, labelled", () => {
    expect(categoryOptions(cats, 'b')).toEqual([{ id: 'a', label: 'Pins' }, { id: 'b', label: 'Old (inactive)' }, { id: 'c', label: 'Zines' }])
  })
  it("does not offer another product's inactive category", () => expect(categoryOptions(cats, 'a').some((c) => c.id === 'b')).toBe(false))
})

describe('variantStockAlerts', () => {
  it('counts active variants that are out or low, ignoring inactive ones', () => {
    const vs = [v({ stock: 0 }), v({ stock: 2 }), v({ stock: 14 }), v({ stock: 0, is_active: false })]
    expect(variantStockAlerts(vs)).toEqual({ out: 1, low: 1 })
    expect(variantStockAlerts([v({ stock: 9 })])).toEqual({ out: 0, low: 0 })
  })
})
