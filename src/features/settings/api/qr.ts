import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { QR_URL_TTL_S, qrPath, signQrPath } from "@/features/cart";
import {
  removeImage,
  saveImage,
  type ImageDeps,
  type PreparedImage,
} from "@/features/products";
import { useActiveStore } from "@/shared/lib/activeStore";
import { supabase } from "@/shared/lib/supabase";
import { LEGACY_QR_PATH, qrObjectPath } from "../domain/qr";

const BUCKET = "store-assets";
export const qrSettingKey = (storeId: string) =>
  ["settings", "promptpay-qr", storeId] as const;

const bucket = () => supabase.storage.from(BUCKET);

/** The raw setting (a path inside the private store-assets bucket, or null). */
export function useQrSetting() {
  const { storeId } = useActiveStore();
  return useQuery({
    queryKey: qrSettingKey(storeId),
    queryFn: async (): Promise<{ path: string | null }> => {
      const { data, error } = await supabase
        .from("settings")
        .select("promptpay_qr_url")
        .eq("store_id", storeId)
        .maybeSingle();
      if (error) throw error;
      return { path: data?.promptpay_qr_url ?? null };
    },
  });
}

/** A short-lived signed URL for the current QR; re-signed a minute before it expires. Never a public URL. */
export function useQrPreview(path: string | null) {
  const { storeId } = useActiveStore();
  const refreshMs = (QR_URL_TTL_S - 60) * 1000;
  const valid = path !== null && qrPath(path).kind === "path";
  return useQuery({
    queryKey: [...qrSettingKey(storeId), "url", path],
    queryFn: () => signQrPath(path ?? ""),
    enabled: valid,
    staleTime: refreshMs,
    refetchInterval: refreshMs,
    gcTime: 0,
    retry: false,
  });
}

/** Supabase-backed I/O for one Store's settings row. Same contract as the product image deps. */
export function qrDeps(storeId: string): ImageDeps {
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
      // A new Store has no settings row yet; this creates it (Owner only, idempotent, never overwrites). Without it the
      // update below would match zero rows and read as a lost race.
      const init = await supabase.rpc("init_store_settings", {
        p_store_id: storeId,
      });
      if (init.error) throw init.error;
      // Compare-and-set on the current value: a replacement by another owner (or tab) is detected, not overwritten.
      const base = supabase
        .from("settings")
        .update({ promptpay_qr_url: next })
        .eq("store_id", storeId);
      const { data, error } = await (
        expected === null
          ? base.is("promptpay_qr_url", null)
          : base.eq("promptpay_qr_url", expected)
      ).select("store_id");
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
  storeId: string,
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
        pathFor: (imageId, ext) => qrObjectPath(storeId, imageId, ext),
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
  const { storeId } = useActiveStore();
  return useMemo(
    () =>
      createQrActions(storeId, qrDeps(storeId), () =>
        qc.invalidateQueries({ queryKey: qrSettingKey(storeId) }),
      ),
    [qc, storeId],
  );
}
