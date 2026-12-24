import { describe, expect, it } from 'vitest'
import { buildProductImageUrl } from './productImage'

describe('buildProductImageUrl', () => {
  it('builds the public object URL from the stored relative path', () => {
    expect(buildProductImageUrl('http://127.0.0.1:54321', 'products/a/b.webp')).toBe(
      'http://127.0.0.1:54321/storage/v1/object/public/product-images/products/a/b.webp',
    )
  })
  it('tolerates a trailing slash on the base URL', () => {
    expect(buildProductImageUrl('https://x.supabase.co/', 'variants/a/b.jpg')).toBe(
      'https://x.supabase.co/storage/v1/object/public/product-images/variants/a/b.jpg',
    )
  })
})
