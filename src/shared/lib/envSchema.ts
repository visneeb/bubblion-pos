import { z } from "zod";

// Shared by the runtime (env.ts) and the build guard (vite.config.ts).
// Only public values belong here; the service-role key must never be referenced by frontend code.
export const envSchema = z.object({
  VITE_SUPABASE_URL: z.url(),
  VITE_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
});

export const LOCAL_SUPABASE_HOSTS = ["127.0.0.1", "localhost"] as const;
export const LOCAL_SUPABASE_API_PORT = "54321";

/**
 * True only for the local Supabase API (http, 127.0.0.1 or localhost, port 54321, no credentials in the URL).
 * Decided on the PARSED hostname, never by pattern matching, so look-alikes such as
 * `http://127.0.0.1.evil.com:54321` or `http://127.0.0.1:54321@evil.com` are rejected.
 */
export function isLocalSupabaseUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return (
      u.protocol === "http:" &&
      (LOCAL_SUPABASE_HOSTS as readonly string[]).includes(u.hostname) &&
      u.port === LOCAL_SUPABASE_API_PORT &&
      u.username === "" &&
      u.password === ""
    );
  } catch {
    return false;
  }
}
