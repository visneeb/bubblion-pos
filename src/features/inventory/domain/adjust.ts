export type AdjustMode = "add" | "remove" | "set";

export const ADJUST_MODES: readonly { value: AdjustMode; label: string }[] = [
  { value: "add", label: "Add" },
  { value: "remove", label: "Remove" },
  { value: "set", label: "Set to" },
];

// Presets only help typing; the database just requires a non-blank reason.
export const REASON_PRESETS = [
  "Received stock",
  "Recount",
  "Damaged or lost",
  "Event giveaway",
  "Other",
] as const;
export type ReasonPreset = (typeof REASON_PRESETS)[number];

// shortcut: booth-scale cap so a typo can't overflow the integer column; raise it if a real stock count needs more.
export const MAX_STOCK = 1_000_000;

export function stockAfter(
  mode: AdjustMode,
  current: number,
  quantity: number,
): number {
  return mode === "add"
    ? current + quantity
    : mode === "remove"
      ? current - quantity
      : quantity;
}

export type AdjustInput = {
  mode: AdjustMode;
  current: number;
  quantity: string;
  preset: ReasonPreset | "";
  note: string;
};
export type AdjustErrors = { quantity?: string; reason?: string };
export type AdjustResult =
  | { ok: true; quantity: number; reason: string; after: number }
  | { ok: false; errors: AdjustErrors };

export function parseAdjust(input: AdjustInput): AdjustResult {
  const errors: AdjustErrors = {};
  const text = input.quantity.trim();
  const quantity = /^\d{1,9}$/.test(text) ? Number(text) : NaN;
  const min = input.mode === "set" ? 0 : 1;

  if (Number.isNaN(quantity)) errors.quantity = "Enter a whole number";
  else if (quantity < min)
    errors.quantity =
      input.mode === "set" ? "Enter 0 or more" : "Enter 1 or more";
  else {
    const after = stockAfter(input.mode, input.current, quantity);
    if (after < 0)
      errors.quantity = `Only ${input.current} in stock. You can't remove ${quantity}.`;
    else if (after > MAX_STOCK)
      errors.quantity = `Stock can't go above ${MAX_STOCK.toLocaleString("en-US")}.`;
  }

  const note = input.note.trim();
  if (input.preset === "") errors.reason = "Pick a reason";
  else if (input.preset === "Other" && note === "")
    errors.reason = "Describe the reason";
  if (errors.quantity || errors.reason) return { ok: false, errors };

  const reason =
    input.preset === "Other"
      ? note
      : note
        ? `${input.preset}: ${note}`
        : input.preset;
  return {
    ok: true,
    quantity,
    reason,
    after: stockAfter(input.mode, input.current, quantity),
  };
}
