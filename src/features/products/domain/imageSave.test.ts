import { describe, expect, it, vi } from 'vitest'
import { IMAGE_PATH_RE } from './image'
import { ImageSaveError, removeImage, saveImage, type ImageDeps } from './imageSave'

const OWNER = 'aaaaaaaa-0000-4000-8000-000000000001'
const NEW_ID = 'dddddddd-1111-4111-8111-111111111111'
const STORE = '33333333-3333-4333-8333-333333333333'
const NEW_PATH = `${STORE}/products/${OWNER}/${NEW_ID}.webp`
const OLD_PATH = `products/${OWNER}/eeeeeeee-2222-4222-8222-222222222222.webp`
const blob = new Blob(['x'], { type: 'image/webp' })

function deps(over: Partial<ImageDeps> = {}) {
  return {
    upload: vi.fn(async () => {}),
    commit: vi.fn(async () => true),
    remove: vi.fn(async () => true),
    newId: () => NEW_ID,
    ...over,
  } satisfies ImageDeps
}
const run = (d: ImageDeps, extra: Partial<Parameters<typeof saveImage>[0]> = {}) =>
  saveImage({ kind: 'product', ownerId: OWNER, storeId: STORE, blob, ext: 'webp', currentPath: null, deps: d, isCancelled: () => false, ...extra })
const code = async (p: Promise<unknown>) => ((await p.catch((e: unknown) => e)) as ImageSaveError).code

describe('saveImage', () => {
  it('uploads to a unique path that matches the database pattern, then commits', async () => {
    const d = deps()
    const out = await run(d)
    expect(out).toEqual({ status: 'saved', path: NEW_PATH, cleanupFailed: false })
    expect(IMAGE_PATH_RE.test(NEW_PATH)).toBe(true)
    expect(d.upload).toHaveBeenCalledWith(NEW_PATH, blob)
    expect(d.commit).toHaveBeenCalledWith(NEW_PATH, null)
    expect(d.remove).not.toHaveBeenCalled()
  })
  it('replace: compare-and-set on the old path, then deletes only that old file', async () => {
    const d = deps()
    const out = await run(d, { currentPath: OLD_PATH })
    expect(out.status).toBe('saved')
    expect(d.commit).toHaveBeenCalledWith(NEW_PATH, OLD_PATH)
    expect(d.remove).toHaveBeenCalledTimes(1)
    expect(d.remove).toHaveBeenCalledWith(OLD_PATH)
  })
  it('reports steps in order', async () => {
    const steps: string[] = []
    await run(deps(), { onStep: (s) => steps.push(s) })
    expect(steps).toEqual(['uploading', 'saving'])
  })

  it('cancelled before saving: zero uploads, zero database calls', async () => {
    const d = deps()
    const out = await run(d, { isCancelled: () => true })
    expect(out).toEqual({ status: 'cancelled' })
    expect(d.upload).not.toHaveBeenCalled()
    expect(d.commit).not.toHaveBeenCalled()
    expect(d.remove).not.toHaveBeenCalled()
  })
  it('cancelled during the upload: the late result attaches nothing and the new file is removed', async () => {
    let cancelled = false
    let finish: () => void = () => {}
    const d = deps({ upload: vi.fn(() => new Promise<void>((r) => { finish = r })) })
    const pending = run(d, { currentPath: OLD_PATH, isCancelled: () => cancelled })
    await Promise.resolve()
    cancelled = true // user cancels while the upload is in flight
    finish() // the upload completes late
    expect(await pending).toEqual({ status: 'cancelled' })
    expect(d.commit).not.toHaveBeenCalled()
    expect(d.remove).toHaveBeenCalledTimes(1)
    expect(d.remove).toHaveBeenCalledWith(NEW_PATH) // never the saved old image
  })
  it('a cancel after saving has begun is ignored (commit point)', async () => {
    let cancelled = false
    const d = deps({ commit: vi.fn(async () => { cancelled = true; return true }) })
    const out = await run(d, { isCancelled: () => cancelled })
    expect(out.status).toBe('saved')
  })

  it('upload fails: error, no database write, nothing deleted', async () => {
    const d = deps({ upload: vi.fn(async () => { throw new Error('network') }) })
    expect(await code(run(d))).toBe('UPLOAD_FAILED')
    expect(d.commit).not.toHaveBeenCalled()
    expect(d.remove).not.toHaveBeenCalled()
  })
  it('database update fails: the new file is removed and the old one is kept', async () => {
    const d = deps({ commit: vi.fn(async () => { throw new Error('db') }) })
    await expect(run(d, { currentPath: OLD_PATH })).rejects.toThrow('db')
    expect(d.remove).toHaveBeenCalledTimes(1)
    expect(d.remove).toHaveBeenCalledWith(NEW_PATH)
  })
  it('changed by someone else (no row updated): conflict, new file removed, old file kept', async () => {
    const d = deps({ commit: vi.fn(async () => false) })
    expect(await code(run(d, { currentPath: OLD_PATH }))).toBe('IMAGE_CHANGED')
    expect(d.remove).toHaveBeenCalledTimes(1)
    expect(d.remove).toHaveBeenCalledWith(NEW_PATH)
  })
  it('old file delete fails: still a success, flagged for the orphan report', async () => {
    const d = deps({ remove: vi.fn(async () => false) })
    expect(await run(d, { currentPath: OLD_PATH })).toEqual({ status: 'saved', path: NEW_PATH, cleanupFailed: true })
  })
})

describe('removeImage', () => {
  it('clears one row and deletes only that file', async () => {
    const d = deps()
    expect(await removeImage({ currentPath: OLD_PATH, deps: d })).toEqual({ cleanupFailed: false })
    expect(d.commit).toHaveBeenCalledTimes(1) // exactly one row-level change, no variant or other row involved
    expect(d.commit).toHaveBeenCalledWith(null, OLD_PATH)
    expect(d.remove).toHaveBeenCalledWith(OLD_PATH)
    expect(d.upload).not.toHaveBeenCalled()
  })
  it('conflict when the row no longer holds that path: nothing deleted', async () => {
    const d = deps({ commit: vi.fn(async () => false) })
    expect(await code(removeImage({ currentPath: OLD_PATH, deps: d }))).toBe('IMAGE_CHANGED')
    expect(d.remove).not.toHaveBeenCalled()
  })
  it('delete failure after clearing the row is reported, not thrown', async () => {
    const d = deps({ remove: vi.fn(async () => false) })
    expect(await removeImage({ currentPath: OLD_PATH, deps: d })).toEqual({ cleanupFailed: true })
  })
})
