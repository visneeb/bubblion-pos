import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { QR_URL_TTL_S, qrPath, signQrPath } from "@/features/cart";
import {
  removeImage,
  saveImage,
  type ImageDeps,
  type PreparedImage,
} from "@/features/products";
import { supabase } from "@/shared/lib/supabase";
import { LEGACY_QR_PATH, qrObjectPath } from "../domain/qr";

const BUCKET = "store-assets";
export const QR_SETTING_KEY = ["settings", "promptpay-qr"] as const;

const bucket = () => supabase.storage.from(BUCKET);

/** The raw setting (a path inside the private store-assets bucket, or null). */
export function useQrSetting() {
  return useQuery({
    queryKey: QR_SETTING_KEY,
    queryFn: async (): Promise<{ path: string | null }> => {
      const { data, error } = await supabase
        .from("settings")
        .select("promptpay_qr_url")
        .maybeSingle();
      if (error) throw error;
      return { path: data?.promptpay_qr_url ?? null };
    },
  });
}

/** A short-lived signed URL for the current QR; re-signed a minute before it expires. Never a public URL. */
export function useQrPreview(path: string | null) {
  const refreshMs = (QR_URL_TTL_S - 60) * 1000;
  const valid = path !== null && qrPath(path).kind === "path";
  return useQuery({
    queryKey: [...QR_SETTING_KEY, "url", path],
    queryFn: () => signQrPath(path ?? ""),
    enabled: valid,
    staleTime: refreshMs,
    refetchInterval: refreshMs,
    gcTime: 0,
    retry: false,
  });
}

/** Supabase-backed I/O for the single settings row. Same contract as the product image deps. */
export function qrDeps(): ImageDeps {
  return {
    async upload(path, blob) {
      const { error } = await bucket().upload(path, blob, {
        contentType: blob.type,
        upsert: false, // names are unique; an existing object is never overwritten
        cacheControl: "300",
      });
      if (error) throw error;
    },
    async commit(next, expected) {
      // Compare-and-set on the current value: a replacement by another owner (or tab) is detected, not overwritten.
      const base = supabase
        .from("settings")
        .update({ promptpay_qr_url: next })
        .eq("id", true);
      const { data, error } = await (
        expected === null
          ? base.is("promptpay_qr_url", null)
          : base.eq("promptpay_qr_url", expected)
      ).select("id");
      if (error) throw error;
      return data.length > 0;
    },
    async remove(path) {
      // shortcut: the pre-M5 local test object is left in place on purpose (local-only data); drop this once it is gone.
      if (path === LEGACY_QR_PATH) return true;
      // The database refuses to delete an object the setting still references.
      const { data, error } = await bucket().remove([path]);
      return !error && data.length > 0;
    },
    newId: () => crypto.randomUUID(),
  };
}

/** Save/remove with the refresh step injected, so invalidation is testable without React. */
export function createQrActions(
  deps: ImageDeps,
  refresh: () => Promise<unknown>,
) {
  return {
    async save(
      image: PreparedImage,
      currentPath: string | null,
      ctl: {
        isCancelled: () => boolean;
        onStep?: (step: "uploading" | "saving") => void;
      },
    ) {
      const out = await saveImage({
        pathFor: qrObjectPath,
        blob: image.blob,
        ext: image.ext,
        currentPath,
        deps,
        ...ctl,
      });
      if (out.status === "saved") await refresh();
      return out;
    },
    async remove(currentPath: string) {
      const out = await removeImage({ currentPath, deps });
      await refresh();
      return out;
    },
  };
}

export function useQrActions() {
  const qc = useQueryClient();
  return useMemo(
    () =>
      createQrActions(qrDeps(), () =>
        qc.invalidateQueries({ queryKey: QR_SETTING_KEY }),
      ),
    [qc],
  );
}
