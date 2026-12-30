import { formatBaht, type Satang } from '@/shared/lib/money'
import { stockLevel } from '@/shared/lib/stock'

export type CatalogVariant = {
  id: string
  name: string
  sku: string
  price_satang: Satang
  stock: number
  is_active: boolean
  image_path: string | null
}

export type CatalogProduct = {
  id: string
  name: string
  description: string | null
  is_active: boolean
  category_id: string | null
  image_path: string | null
  category: { id: string; name: string; is_active: boolean } | null
  variants: CatalogVariant[]
}

export type ProductSummary = {
  activeVariantCount: number
  /** Active variants only. */
  totalStock: number
  /** Active variants only; null when there are none. */
  minPrice: Satang | null
  maxPrice: Satang | null
}

// Inactive variants never count toward a product's headline numbers; the detail rows still list them.
export function summarizeProduct(variants: readonly CatalogVariant[]): ProductSummary {
  const active = variants.filter((v) => v.is_active)
  if (active.length === 0) return { activeVariantCount: 0, totalStock: 0, minPrice: null, maxPrice: null }
  const prices = active.map((v) => v.price_satang)
  return {
    activeVariantCount: active.length,
    totalStock: active.reduce((sum, v) => sum + v.stock, 0),
    minPrice: Math.min(...prices),
    maxPrice: Math.max(...prices),
  }
}

/** How many ACTIVE variants are sold out / running low. The product card shows these, not just the total. */
export function variantStockAlerts(variants: readonly CatalogVariant[]): { out: number; low: number } {
  const levels = variants.filter((v) => v.is_active).map((v) => stockLevel(v.stock))
  return { out: levels.filter((l) => l === 'out').length, low: levels.filter((l) => l === 'low').length }
}

export function formatPriceRange(s: ProductSummary): string {
  if (s.minPrice === null || s.maxPrice === null) return 'No active variants'
  return s.minPrice === s.maxPrice ? formatBaht(s.minPrice) : `${formatBaht(s.minPrice)} – ${formatBaht(s.maxPrice)}`
}

export type StatusFilter = 'all' | 'low' | 'out' | 'inactive'
export type CatalogFilters = { query: string; categoryId: string; status: StatusFilter }

// Low / out are judged per ACTIVE variant (app-wide thresholds): a product matches when any of its active variants does,
// so a sold-out size is found even if the product has plenty in total. Inactive products only match "inactive".
function matchesStatus(p: CatalogProduct, status: StatusFilter): boolean {
  if (status === 'all') return true
  if (status === 'inactive') return !p.is_active
  if (!p.is_active) return false
  return p.variants.some((v) => v.is_active && stockLevel(v.stock) === status)
}

function matchesQuery(p: CatalogProduct, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return p.name.toLowerCase().includes(q) || p.variants.some((v) => v.sku.toLowerCase().includes(q) || v.name.toLowerCase().includes(q))
}

export function filterProducts(products: readonly CatalogProduct[], f: CatalogFilters): CatalogProduct[] {
  return products.filter(
    (p) => matchesQuery(p, f.query) && (f.categoryId === '' || p.category_id === f.categoryId) && matchesStatus(p, f.status),
  )
}

/** Chip counts respect the search and category filters, not the status chip itself. */
export function statusCounts(products: readonly CatalogProduct[], f: Omit<CatalogFilters, 'status'>): Record<StatusFilter, number> {
  const base = (status: StatusFilter) => filterProducts(products, { ...f, status }).length
  return { all: base('all'), low: base('low'), out: base('out'), inactive: base('inactive') }
}

export type CategoryOption = { id: string; label: string }

/** Categories a product may be put in: active ones, plus its current one if that has since been deactivated (kept, not hidden). */
export function categoryOptions(all: readonly { id: string; name: string; is_active: boolean }[], currentId: string | null): CategoryOption[] {
  return all
    .filter((c) => c.is_active || c.id === currentId)
    .map((c) => ({ id: c.id, label: c.is_active ? c.name : `${c.name} (inactive)` }))
}
