const LABEL: Record<string, string> = {
  initial: "Initial stock",
  sale: "Sale",
  cancel_restore: "Order cancelled",
  adjust_add: "Added",
  adjust_remove: "Removed",
  adjust_set: "Set to count",
};

export function movementLabel(type: string): string {
  return LABEL[type] ?? type;
}

/** "+5", "−3" (true minus sign), "0". */
export function formatDelta(delta: number): string {
  return delta > 0 ? `+${delta}` : delta < 0 ? `\u2212${Math.abs(delta)}` : "0";
}

export const HISTORY_LIMIT = 50;

// The booth runs on Bangkok time (same convention as the dashboard's day boundaries).
const when = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Bangkok",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
export const formatWhen = (iso: string): string => when.format(new Date(iso));
