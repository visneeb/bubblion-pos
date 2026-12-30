import { describe, expect, it } from 'vitest'
import {
  IMAGE_LIMITS,
  IMAGE_PATH_RE,
  checkSourceFile,
  checkSourceSize,
  effectiveImagePath,
  fitWithin,
  imagePath,
  outputExt,
  sniffImageType,
} from './image'

const bytes = (...b: number[]) => new Uint8Array(b)
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46)
const PNG = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0)
const WEBP = bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50)
const text = (s: string) => new TextEncoder().encode(s)

describe('sniffImageType (real format from magic bytes)', () => {
  it('accepts JPEG, PNG and WebP', () => {
    expect(sniffImageType(JPEG)).toBe('jpeg')
    expect(sniffImageType(PNG)).toBe('png')
    expect(sniffImageType(WEBP)).toBe('webp')
  })
  it('rejects GIF, HEIC, SVG, empty and truncated files', () => {
    expect(sniffImageType(text('GIF89a......'))).toBeNull()
    expect(sniffImageType(bytes(0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63))).toBeNull()
    expect(sniffImageType(text('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull()
    expect(sniffImageType(bytes())).toBeNull()
    expect(sniffImageType(bytes(0x89, 0x50, 0x4e))).toBeNull()
    expect(sniffImageType(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45))).toBeNull() // RIFF WAVE
  })
})

describe('checkSourceFile', () => {
  it('rejects empty and non-image files (a renamed text file)', () => {
    expect(checkSourceFile(0, JPEG)).toBe('NOT_AN_IMAGE')
    expect(checkSourceFile(100, text('hello world, not an image'))).toBe('NOT_AN_IMAGE')
  })
  it('enforces the 10 MB source cap at the boundary', () => {
    expect(checkSourceFile(IMAGE_LIMITS.maxSourceBytes, PNG)).toBeNull()
    expect(checkSourceFile(IMAGE_LIMITS.maxSourceBytes + 1, PNG)).toBe('TOO_LARGE')
  })
})

describe('checkSourceSize', () => {
  it('allows up to 12 MP and 8000 px, rejects beyond', () => {
    expect(checkSourceSize(4000, 3000)).toBeNull()
    expect(checkSourceSize(4000, 3001)).toBe('TOO_MANY_PIXELS')
    expect(checkSourceSize(8000, 1000)).toBeNull()
    expect(checkSourceSize(8001, 100)).toBe('TOO_MANY_PIXELS')
  })
  it('treats zero size as unreadable', () => {
    expect(checkSourceSize(0, 10)).toBe('UNREADABLE')
  })
})

describe('fitWithin', () => {
  it('scales the longest side to 640 and keeps the ratio', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 640, height: 480 })
    expect(fitWithin(1000, 2000)).toEqual({ width: 320, height: 640 })
  })
  it('never scales up', () => {
    expect(fitWithin(300, 200)).toEqual({ width: 300, height: 200 })
  })
})

describe('outputExt', () => {
  it('accepts only what the bucket accepts', () => {
    expect(outputExt('image/webp')).toBe('webp')
    expect(outputExt('image/jpeg')).toBe('jpg')
    expect(outputExt('image/png')).toBeNull()
  })
})

describe('imagePath', () => {
  const owner = 'aaaaaaaa-0000-4000-8000-000000000001'
  const img = 'dddddddd-1111-4111-8111-111111111111'
  const store = '33333333-3333-4333-8333-333333333333'
  it('builds paths that match the database pattern', () => {
    expect(imagePath(store, 'product', owner, img, 'webp')).toBe(`${store}/products/${owner}/${img}.webp`)
    expect(imagePath(store, 'variant', owner, img, 'jpg')).toBe(`${store}/variants/${owner}/${img}.jpg`)
    expect(IMAGE_PATH_RE.test(imagePath(store, 'product', owner, img, 'webp'))).toBe(true)
  })
  it('legacy unprefixed paths still match, so existing images keep showing', () => {
    expect(IMAGE_PATH_RE.test(`products/${owner}/${img}.webp`)).toBe(true)
    expect(IMAGE_PATH_RE.test(`variants/${owner}/${img}.jpg`)).toBe(true)
  })
  it('the pattern rejects other shapes', () => {
    expect(IMAGE_PATH_RE.test(`products/${owner}/${img}.png`)).toBe(false)
    expect(IMAGE_PATH_RE.test(`other/${owner}/${img}.webp`)).toBe(false)
    expect(IMAGE_PATH_RE.test('https://evil.example/x.webp')).toBe(false)
    expect(IMAGE_PATH_RE.test(`products/not-a-uuid/${img}.webp`)).toBe(false)
    expect(IMAGE_PATH_RE.test(`not-a-store/products/${owner}/${img}.webp`)).toBe(false)
  })
})

describe('effectiveImagePath (variant, then product, then placeholder)', () => {
  const own = 'variants/v/own.webp'
  const shared = 'products/p/shared.webp'
  it("uses the variant's own image first", () => {
    expect(effectiveImagePath({ image_path: own }, { image_path: shared })).toBe(own)
  })
  it('falls back to the product image', () => {
    expect(effectiveImagePath({ image_path: null }, { image_path: shared })).toBe(shared)
  })
  it('returns null (placeholder) when neither exists', () => {
    expect(effectiveImagePath({ image_path: null }, { image_path: null })).toBeNull()
  })
  it('several variants without images all share the product image', () => {
    const product = { image_path: shared }
    const variants = [{ image_path: null }, { image_path: null }, { image_path: own }]
    expect(variants.map((v) => effectiveImagePath(v, product))).toEqual([shared, shared, own])
  })
  it('removing the product image leaves variant images untouched', () => {
    const variants = [{ image_path: own }, { image_path: null }]
    const before = { image_path: shared }
    const after = { image_path: null }
    expect(variants.map((v) => effectiveImagePath(v, before))).toEqual([own, shared])
    expect(variants.map((v) => effectiveImagePath(v, after))).toEqual([own, null])
    expect(variants).toEqual([{ image_path: own }, { image_path: null }]) // data itself never changed
  })
})
