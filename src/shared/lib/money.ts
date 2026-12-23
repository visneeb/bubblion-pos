import { z } from "zod";

// Money is always integer satang (1 THB = 100 satang). Floats never touch
// calculations; THB formatting is for display only.
export type Satang = number;

export const satangSchema = z
  .number()
  .int()
  .nonnegative()
  .refine(Number.isSafeInteger, "Amount too large");

const baht = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

/** 125000 -> "THB 1,250", 8550 -> "THB 85.5" */
export function formatBaht(amount: Satang): string {
  return `THB\u00A0${baht.format(satangSchema.parse(amount) / 100)}`;
}

/** Parse a user-typed baht amount ("85", "85.5", "1,250.25") into satang, or null if invalid. */
export function parseBahtToSatang(input: string): Satang | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(
    input.trim().replaceAll(",", ""),
  );
  if (!match) return null;
  const satang =
    Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return Number.isSafeInteger(satang) ? satang : null;
}

/** 28000 -> "280", 28050 -> "280.50": the value to prefill a baht input with (round-trips through parseBahtToSatang). */
export function satangToBahtInput(amount: Satang): string {
  const whole = Math.trunc(amount / 100);
  const cents = amount % 100;
  return cents === 0
    ? String(whole)
    : `${whole}.${String(cents).padStart(2, "0")}`;
}
