import { QueryClient } from '@tanstack/react-query'

// networkMode 'always' for mutations: by default TanStack pauses mutations while
// offline and fires them on reconnect. That would be an offline checkout queue,
// which is an explicit non-goal (duplicate/stale-stock risk).
export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { staleTime: 15_000 },
      mutations: { networkMode: 'always', retry: false },
    },
  })
}
