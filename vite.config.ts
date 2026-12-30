import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";
import { defineConfig } from "vitest/config";
import { envSchema, isLocalSupabaseUrl } from "./src/shared/lib/envSchema.ts";

// Build guard: a production bundle must never ship without config.
// Messages name variables only, never values.
function assertBuildEnv(mode: string) {
  const raw = loadEnv(mode, process.cwd(), "VITE_");
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const keys = [...new Set(parsed.error.issues.map((i) => i.path.join(".")))];
    throw new Error(
      `Build aborted: missing or invalid env var(s): ${keys.join(", ")}. See .env.example.`,
    );
  }
}

// Local guard: dev server, tests and local builds may only talk to the local Supabase stack. Decided on the PARSED
// hostname (see isLocalSupabaseUrl). Only a Vercel build (which sets VERCEL=1) may use a hosted project. Messages
// never include the value. A missing URL is left to assertBuildEnv / the runtime check.
function assertLocalEnv(mode: string) {
  if (process.env.VERCEL) return;
  const url = loadEnv(mode, process.cwd(), "VITE_").VITE_SUPABASE_URL;
  if (url && !isLocalSupabaseUrl(url))
    throw new Error(
      "Aborted: VITE_SUPABASE_URL is not the local Supabase stack (http://127.0.0.1:54321). Fix .env / .env.local; only Vercel builds may use a hosted project.",
    );
}

export default defineConfig(({ command, mode }) => {
  assertLocalEnv(mode);
  if (command === "build") assertBuildEnv(mode);
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    // Domain logic is pure TS, so tests run in node without a DOM.
    test: { environment: "node", include: ["src/**/*.test.ts"] },
  };
});
