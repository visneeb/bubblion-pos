import { describe, expect, it } from 'vitest'
import { buildCreateProductArgs, duplicateSkuIndexes, newVariantSchema, normalizeSku, parseForm, productFieldsSchema, variantFieldsSchema } from './forms'

describe('variant form', () => {
  it('normalises SKU, converts baht to satang and trims', () => {
    const r = parseForm(newVariantSchema, { name: ' Chibi A ', sku: ' cs-stn-01 ', price: '280.5', stock: '14' })
    expect(r).toEqual({ ok: true, value: { name: 'Chibi A', sku: 'CS-STN-01', price: 28050, stock: 14 } })
  })
  it('reports every bad field once, by field name', () => {
    const r = parseForm(newVariantSchema, { name: ' ', sku: '', price: 'abc', stock: '-1' })
    expect(r).toEqual({
      ok: false,
      errors: { name: 'Enter a name', sku: 'Enter a SKU', price: 'Enter a price like 280 or 280.50', stock: 'Enter a whole number, 0 or more' },
    })
  })
  it('rejects fractions of a satang and fractional stock', () => {
    expect(parseForm(variantFieldsSchema, { name: 'a', sku: 'a', price: '1.234' }).ok).toBe(false)
    expect(parseForm(newVariantSchema, { name: 'a', sku: 'a', price: '1', stock: '1.5' }).ok).toBe(false)
  })
  it('accepts a zero price and zero stock', () => expect(parseForm(newVariantSchema, { name: 'a', sku: 'a', price: '0', stock: '0' }).ok).toBe(true))
  it('existing-variant edits have no stock field', () => expect(parseForm(variantFieldsSchema, { name: 'a', sku: 'b', price: '5' }).ok).toBe(true))
})

describe('product form', () => {
  it('requires a name', () => expect(parseForm(productFieldsSchema, { name: ' ', description: '', categoryId: '' })).toEqual({ ok: false, errors: { name: 'Enter a product name' } }))
})

describe('duplicateSkuIndexes', () => {
  it('flags later rows that repeat a SKU, ignoring case and padding', () => {
    expect([...duplicateSkuIndexes(['A-1', 'b-2', ' a-1 ', 'B-2', 'C'])]).toEqual([2, 3])
  })
  it('ignores blanks', () => expect(duplicateSkuIndexes(['', ' ', 'x']).size).toBe(0))
  it('normalizeSku', () => expect(normalizeSku('  ab-1 ')).toBe('AB-1'))
})

describe('buildCreateProductArgs', () => {
  const variants = [{ name: 'Default', sku: 'CS-1', price: 18000, stock: 20 }]
  it('omits empty optional fields and uses satang', () => {
    expect(buildCreateProductArgs('s1', { name: 'Pin', description: '', categoryId: '' }, variants)).toEqual({
      p_store_id: 's1',
      p_product: { name: 'Pin' },
      p_variants: [{ name: 'Default', sku: 'CS-1', price_satang: 18000, stock: 20 }],
    })
  })
  it('passes description and category when set', () => {
    expect(buildCreateProductArgs('s1', { name: 'Pin', description: 'd', categoryId: 'c1' }, variants).p_product).toEqual({ name: 'Pin', description: 'd', category_id: 'c1' })
  })
})
