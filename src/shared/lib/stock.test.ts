import { describe, expect, it } from 'vitest'
import { LOW_STOCK_MAX, stockLabel, stockLevel } from './stock'

describe('stock', () => {
  it('classifies levels at the boundaries', () => {
    expect(stockLevel(0)).toBe('out')
    expect(stockLevel(-1)).toBe('out')
    expect(stockLevel(1)).toBe('low')
    expect(stockLevel(LOW_STOCK_MAX)).toBe('low')
    expect(stockLevel(LOW_STOCK_MAX + 1)).toBe('in')
  })
  it('labels like the design system', () => {
    expect(stockLabel(0)).toBe('Out of stock')
    expect(stockLabel(2)).toBe('Low: 2 left')
    expect(stockLabel(18)).toBe('18 in stock')
  })
})
