import { z } from 'zod'

// Fail fast at startup if config is missing. Only the public anon key belongs here;
// the service-role key must never be referenced by frontend code.
const envSchema = z.object({
  VITE_SUPABASE_URL: z.url(),
  VITE_SUPABASE_ANON_KEY: z.string().min(1),
})

export const env = envSchema.parse(import.meta.env)
