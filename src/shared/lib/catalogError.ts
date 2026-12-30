// Maps database errors to seller-facing messages. RPCs raise a stable code as the message;
// direct table writes surface Postgres SQLSTATE codes and constraint names instead.
const BY_CODE: Record<string, string> = {
  FORBIDDEN: "Your account can't make this change.",
  REASON_REQUIRED: "Enter a reason for this change.",
  VALIDATION: "Some values are not valid. Check the form and try again.",
  NOT_FOUND: "This item no longer exists. Refresh and try again.",
  DUPLICATE_SKU: "That SKU is already used by another variant.",
  DUPLICATE_CATEGORY: "A category with that name already exists.",
  LAST_ACTIVE_VARIANT:
    "A product needs at least one active variant. Hide the product first, or activate another variant.",
  NO_ACTIVE_VARIANT:
    "Activate at least one variant before showing this product in the POS.",
  CATEGORY_INACTIVE: "That category is inactive. Pick an active category.",
  STOCK_NOT_SET:
    "The variant was created, but its starting stock was not set. Use Adjust to add it.",
  IMAGE_CHANGED:
    "This image was changed by someone else. Reload and try again.",
  UPLOAD_FAILED: "The photo could not be uploaded. Check the connection and try again.",
  STORE_ARCHIVED:
    "This store is archived and read-only. An owner can unarchive it.",
  ALREADY_MEMBER: "That person is already a member of this store.",
  STORE_LIMIT: "You have reached the limit of 10 stores.",
  LAST_OWNER:
    "A store needs at least one active owner. Make someone else an owner first.",
  NOT_SAVED:
    "Nothing was saved. The item may have been removed or you may not have access.",
};

export type CatalogErrorCode = keyof typeof BY_CODE;

/** Stable code for an error from supabase-js (PostgrestError) or a thrown Error; null if unknown. */
export function catalogErrorCode(e: unknown): CatalogErrorCode | null {
  if (typeof e !== "object" || e === null) return null;
  const { message, code } = e as { message?: unknown; code?: unknown };
  const text = typeof message === "string" ? message : "";
  if (text in BY_CODE) return text;
  if (code === "23505") {
    if (text.includes("sku")) return "DUPLICATE_SKU";
    if (text.includes("categories_name")) return "DUPLICATE_CATEGORY";
  }
  if (code === "42501") return "FORBIDDEN";
  return null;
}

export function catalogErrorMessage(e: unknown): string {
  const code = catalogErrorCode(e);
  if (code) return BY_CODE[code] ?? "Something went wrong.";
  const text = e instanceof Error ? e.message : "";
  if (/failed to fetch|network|load failed/i.test(text))
    return "Can't reach the server. Check the connection and try again.";
  return "Something went wrong. Try again.";
}
