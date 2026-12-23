import { envSchema } from "./envSchema";

// Fail fast at startup if config is missing.
export const env = envSchema.parse(import.meta.env);
