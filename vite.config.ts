import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'
import { envSchema } from './src/shared/lib/envSchema.ts'

// Build guard: a production bundle must never ship without config.
// Messages name variables only, never values.
function assertBuildEnv(mode: string) {
  const raw = loadEnv(mode, process.cwd(), 'VITE_')
  const parsed = envSchema.safeParse(raw)
  if (!parsed.success) {
    const keys = [...new Set(parsed.error.issues.map((i) => i.path.join('.')))]
    throw new Error(`Build aborted: missing or invalid env var(s): ${keys.join(', ')}. See .env.example.`)
  }
}

export default defineConfig(({ command, mode }) => {
  if (command === 'build') assertBuildEnv(mode)
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    // Domain logic is pure TS, so tests run in node without a DOM.
    test: { environment: 'node', include: ['src/**/*.test.ts'] },
  }
})
