export type StockLevel = 'in' | 'low' | 'out'

// shortcut: fixed threshold, make it an owner setting when asked.
export const LOW_STOCK_MAX = 3

export function stockLevel(stock: number): StockLevel {
  if (stock <= 0) return 'out'
  return stock <= LOW_STOCK_MAX ? 'low' : 'in'
}

// Wording follows the design-system sticker sheet.
export function stockLabel(stock: number): string {
  const level = stockLevel(stock)
  if (level === 'out') return 'Out of stock'
  return level === 'low' ? `Low: ${stock} left` : `${stock} in stock`
}
