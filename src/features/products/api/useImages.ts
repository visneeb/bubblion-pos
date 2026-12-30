import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { useActiveStore } from "@/shared/lib/activeStore";
import { catalogKey } from "@/shared/lib/catalogKeys";
import { PRODUCT_IMAGES_BUCKET } from "@/shared/lib/productImage";
import { supabase } from "@/shared/lib/supabase";
import type { ImageKind } from "../domain/image";
import {
  removeImage,
  saveImage,
  type ImageDeps,
  type SaveOutcome,
} from "../domain/imageSave";
import type { PreparedImage } from "../domain/imageProcessing";

const bucket = () => supabase.storage.from(PRODUCT_IMAGES_BUCKET);

/** Supabase-backed I/O for one product or variant row. */
export function imageDeps(
  storeId: string,
  kind: ImageKind,
  id: string,
): ImageDeps {
  return {
    async upload(path, blob) {
      const { error } = await bucket().upload(path, blob, {
        contentType: blob.type,
        upsert: false,
        cacheControl: "31536000", // names are unique and immutable
      });
      if (error) throw error;
    },
    async commit(next, expected) {
      // Compare-and-set on the current value, so a concurrent change by another seller is detected, not overwritten.
      const rows =
        kind === "product"
          ? await casUpdate(storeId, "products", id, next, expected)
          : await casUpdate(storeId, "product_variants", id, next, expected);
      return rows > 0;
    },
    async remove(path) {
      const { data, error } = await bucket().remove([path]);
      return !error && data.length > 0;
    },
    newId: () => crypto.randomUUID(),
  };
}

async function casUpdate(
  storeId: string,
  table: "products" | "product_variants",
  id: string,
  next: string | null,
  expected: string | null,
): Promise<number> {
  const base = supabase
    .from(table)
    .update({ image_path: next })
    .eq("id", id)
    .eq("store_id", storeId);
  const { data, error } = await (
    expected === null
      ? base.is("image_path", null)
      : base.eq("image_path", expected)
  ).select("id");
  if (error) throw error;
  return data.length;
}

export type SaveControl = {
  isCancelled: () => boolean;
  onStep?: (step: "uploading" | "saving") => void;
};

export function useImageActions(kind: ImageKind, ownerId: string) {
  const qc = useQueryClient();
  const { storeId } = useActiveStore();
  return useMemo(() => {
    const deps = imageDeps(storeId, kind, ownerId);
    const refresh = () => qc.invalidateQueries({ queryKey: catalogKey(storeId) });
    return {
      async save(
        image: PreparedImage,
        currentPath: string | null,
        ctl: SaveControl,
      ): Promise<SaveOutcome> {
        const out = await saveImage({
          kind,
          ownerId,
          storeId,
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
  }, [kind, ownerId, qc, storeId]);
}

/**
 * After create_product: attach the photos the user picked on the create form. Variant ids are looked up by SKU
 * (create_product returns only the product id). A failed photo never undoes the product.
 */
export function useAttachNewImages() {
  const qc = useQueryClient();
  const { storeId } = useActiveStore();
  return async (
    productId: string,
    pending: {
      product: PreparedImage | null;
      variantsBySku: ReadonlyMap<string, PreparedImage>;
    },
  ): Promise<{ failed: string[] }> => {
    const failed: string[] = [];
    const attach = async (
      kind: ImageKind,
      id: string,
      image: PreparedImage,
      label: string,
    ) => {
      try {
        await saveImage({
          kind,
          ownerId: id,
          storeId,
          blob: image.blob,
          ext: image.ext,
          currentPath: null,
          deps: imageDeps(storeId, kind, id),
          isCancelled: () => false,
        });
      } catch {
        failed.push(label);
      }
    };
    if (pending.product)
      await attach("product", productId, pending.product, "product photo");
    if (pending.variantsBySku.size > 0) {
      const { data } = await supabase
        .from("product_variants")
        .select("id, sku")
        .eq("product_id", productId)
        .eq("store_id", storeId);
      for (const v of data ?? []) {
        const image = pending.variantsBySku.get(v.sku);
        if (image) await attach("variant", v.id, image, `photo for ${v.sku}`);
      }
    }
    await qc.invalidateQueries({ queryKey: catalogKey(storeId) });
    return { failed };
  };
}
