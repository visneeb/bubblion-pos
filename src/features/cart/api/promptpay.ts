import { supabase } from "@/shared/lib/supabase";
import { qrPath } from "../domain/checkout";

const BUCKET = "store-assets";
// Seconds. The page refreshes the URL before this runs out (see CheckoutDialog); an already rendered
// image keeps showing after expiry, and a failed load asks for a new one.
export const QR_URL_TTL_S = 300;

export type QrResult =
  | { kind: "missing" }
  | { kind: "invalid" }
  | { kind: "ready"; url: string };

/** Signs a stored QR path for QR_URL_TTL_S. Throws on failure; never returns a guessed URL. */
export async function signQrPath(path: string): Promise<string> {
  const signed = await supabase.storage
    .from(BUCKET)
    .createSignedUrl(path, QR_URL_TTL_S);
  if (signed.error || !signed.data?.signedUrl)
    throw signed.error ?? new Error("No signed URL");
  return signed.data.signedUrl;
}

/** Reads the configured QR path and signs it. Throws on any lookup/signing failure; never invents a QR. */
export async function fetchPromptPayQr(storeId: string): Promise<QrResult> {
  const { data, error } = await supabase
    .from("settings")
    .select("promptpay_qr_url")
    .eq("store_id", storeId)
    .maybeSingle();
  if (error) throw error;
  const p = qrPath(data?.promptpay_qr_url ?? null);
  if (p.kind !== "path") return p;
  return { kind: "ready", url: await signQrPath(p.path) };
}
