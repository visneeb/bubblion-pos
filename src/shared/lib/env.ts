import { envSchema, isLocalSupabaseUrl } from "./envSchema";

// Fail fast at startup if config is missing.
export const env = envSchema.parse(import.meta.env);

// Development must never talk to a hosted project (names the variable only, never its value).
if (import.meta.env.DEV && !isLocalSupabaseUrl(env.VITE_SUPABASE_URL))
  throw new Error(
    "VITE_SUPABASE_URL must be the local Supabase stack (http://127.0.0.1:54321) in development.",
  );
