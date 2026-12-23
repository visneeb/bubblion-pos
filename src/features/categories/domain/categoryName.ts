import { z } from "zod";

// Uniqueness (case-insensitive, trimmed) is enforced by the database; this only shapes the input.
export const categoryNameSchema = z
  .string()
  .trim()
  .min(1, "Enter a name")
  .max(60, "Keep it under 60 characters");

export function parseCategoryName(
  input: string,
): { ok: true; value: string } | { ok: false; error: string } {
  const r = categoryNameSchema.safeParse(input);
  return r.success
    ? { ok: true, value: r.data }
    : { ok: false, error: r.error.issues[0]?.message ?? "Invalid name" };
}
