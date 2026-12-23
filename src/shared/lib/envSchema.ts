import { z } from "zod";

// Shared by the runtime (env.ts) and the build guard (vite.config.ts).
// Only public values belong here; the service-role key must never be referenced by frontend code.
export const envSchema = z.object({
  VITE_SUPABASE_URL: z.url(),
  VITE_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
});
