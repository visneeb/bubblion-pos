import { describe, expect, it } from 'vitest'
import { createQueryClient } from './queryClient'

describe('createQueryClient', () => {
  it('never queues or retries mutations while offline', () => {
    const { mutations } = createQueryClient().getDefaultOptions()
    expect(mutations?.networkMode).toBe('always')
    expect(mutations?.retry).toBe(false)
  })
})
