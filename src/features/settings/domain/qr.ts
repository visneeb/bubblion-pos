// Pure rules for the owner-managed PromptPay QR. No React, Supabase or other layers.
// The path format mirrors the CHECK constraint and Storage insert policy in migration 20260101000500.

/** JPEG and WebP only (PNG is refused up front). The processed result is re-encoded to WebP, or JPEG as a fallback. */
export const QR_SOURCE_TYPES = ["jpeg", "webp"] as const;
export const QR_ACCEPT = "image/jpeg,image/webp";

/** New objects are immutable (a fresh uuid per upload, never overwritten) and live under their Store. */
export const qrObjectPath = (
  storeId: string,
  imageId: string,
  ext: "webp" | "jpg",
) => `${storeId}/promptpay/${imageId}.${ext}`;

/** The one pre-M5 test object kept as the database's legacy exception. Never deleted by cleanup. */
export const LEGACY_QR_PATH = "promptpay/test-qr.png";

/** Only an active owner manages the QR. The database enforces this too; this only decides what to show. */
export const canManageQr = (profile: { role: string; is_active: boolean }) =>
  profile.role === "owner" && profile.is_active;

export const QR_SAVE_WARNING =
  "Customers will pay into this QR. Scan it with your banking app before you save it.";
export const QR_EMPTY_BODY =
  "PromptPay checkout is unavailable until you add the shop's QR. Cash still works.";
export const QR_INVALID_MESSAGE =
  "The saved QR setting is not a valid path, so PromptPay checkout is unavailable. Upload a new QR to fix it.";
export const QR_LOAD_ERROR =
  "Couldn't load the current QR. Check your connection and try again.";
