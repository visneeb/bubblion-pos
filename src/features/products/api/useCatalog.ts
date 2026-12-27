import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { adjustStock } from "@/features/inventory";
import { useActiveStore } from "@/shared/lib/activeStore";
import { catalogKey } from "@/shared/lib/catalogKeys";
import { supabase } from "@/shared/lib/supabase";
import {
  buildCreateProductArgs,
  type NewProduct,
  type NewVariant,
} from "../domain/forms";
import type { CatalogProduct } from "../domain/catalog";

const productsKey = (storeId: string) =>
  [...catalogKey(storeId), "products"] as const;

// One query for the whole catalogue of the ACTIVE Store (booth scale). Realtime later only invalidates this key.
// The explicit store_id filter matters: a user in two Stores can read both through RLS, and must not see them mixed.
export async function fetchCatalog(storeId: string): Promise<CatalogProduct[]> {
  const { data, error } = await supabase
    .from("products")
    .select(
      // Hints name the store-scoped composite keys: each pair of tables has two keys since M6B-2, which makes a bare embed ambiguous (PGRST201).
      "id, name, description, is_active, category_id, image_path, categories!products_store_category_fkey(id, name, is_active), product_variants!product_variants_store_product_fkey(id, name, sku, price_satang, stock, is_active, image_path)",
    )
    .eq("store_id", storeId)
    .order("name")
    .order("created_at", { referencedTable: "product_variants" });
  if (error) throw error;
  return data.map(({ categories, product_variants, ...p }) => ({
    ...p,
    category: categories,
    variants: product_variants,
  }));
}

export function useCatalog() {
  const { storeId } = useActiveStore();
  return useQuery({
    queryKey: productsKey(storeId),
    queryFn: () => fetchCatalog(storeId),
  });
}

function useCatalogMutation<A, R>(
  fn: (args: A) => Promise<R>,
  settle: "success" | "settled" = "success",
) {
  const qc = useQueryClient();
  const { storeId } = useActiveStore();
  const invalidate = () =>
    qc.invalidateQueries({ queryKey: catalogKey(storeId) });
  return useMutation({
    mutationFn: fn,
    ...(settle === "success"
      ? { onSuccess: invalidate }
      : { onSettled: invalidate }),
  });
}

// An update matching no row (RLS hides everything from an inactive seller) must not look like a success.
const NOT_SAVED = { message: "NOT_SAVED" };

const createResult = z.object({ product_id: z.string() });

export async function createProduct(
  storeId: string,
  args: { product: NewProduct; variants: readonly NewVariant[] },
) {
  const { data, error } = await supabase.rpc(
    "create_product",
    buildCreateProductArgs(storeId, args.product, args.variants),
  );
  if (error) throw error;
  return createResult.parse(data);
}

export function useCreateProduct() {
  const { storeId } = useActiveStore();
  return useCatalogMutation(
    (args: { product: NewProduct; variants: readonly NewVariant[] }) =>
      createProduct(storeId, args),
  );
}

export function useUpdateProduct() {
  const { storeId } = useActiveStore();
  return useCatalogMutation(
    async (a: {
      id: string;
      name: string;
      description: string;
      categoryId: string;
    }) => {
      const { data, error } = await supabase
        .from("products")
        .update({
          name: a.name,
          description: a.description || null,
          category_id: a.categoryId || null,
        })
        .eq("id", a.id)
        .eq("store_id", storeId)
        .select("id");
      if (error) throw error;
      if (data.length === 0) throw NOT_SAVED;
    },
  );
}

export async function setProductActive(
  storeId: string,
  a: { id: string; active: boolean },
) {
  const { error } = await supabase.rpc("set_product_active", {
    p_store_id: storeId,
    p_product_id: a.id,
    p_active: a.active,
  });
  if (error) throw error;
}

export function useSetProductActive() {
  const { storeId } = useActiveStore();
  return useCatalogMutation((a: { id: string; active: boolean }) =>
    setProductActive(storeId, a),
  );
}

export function useUpdateVariant() {
  const { storeId } = useActiveStore();
  return useCatalogMutation(
    async (a: { id: string; name: string; sku: string; price: number }) => {
      const { data, error } = await supabase
        .from("product_variants")
        .update({ name: a.name, sku: a.sku, price_satang: a.price })
        .eq("id", a.id)
        .eq("store_id", storeId)
        .select("id");
      if (error) throw error;
      if (data.length === 0) throw NOT_SAVED;
    },
  );
}

export async function setVariantActive(
  storeId: string,
  a: { id: string; active: boolean },
) {
  const { error } = await supabase.rpc("set_variant_active", {
    p_store_id: storeId,
    p_variant_id: a.id,
    p_active: a.active,
  });
  if (error) throw error;
}

export function useSetVariantActive() {
  const { storeId } = useActiveStore();
  return useCatalogMutation((a: { id: string; active: boolean }) =>
    setVariantActive(storeId, a),
  );
}

// Two steps: the variant is inserted with stock 0 (stock is not directly writable), then the starting
// stock goes through adjust_stock so it is audited. If step 2 fails the variant exists at 0: say so.
// Refresh in every case so the new variant shows up.
export async function addVariant(
  storeId: string,
  a: { productId: string; variant: NewVariant },
) {
  const { data, error } = await supabase
    .from("product_variants")
    .insert({
      store_id: storeId,
      product_id: a.productId,
      name: a.variant.name,
      sku: a.variant.sku,
      price_satang: a.variant.price,
    })
    .select("id")
    .single();
  if (error) throw error;
  if (a.variant.stock > 0) {
    try {
      await adjustStock({
        storeId,
        variantId: data.id,
        mode: "add",
        quantity: a.variant.stock,
        reason: "Initial stock",
      });
    } catch {
      throw { message: "STOCK_NOT_SET" };
    }
  }
}

export function useAddVariant() {
  const { storeId } = useActiveStore();
  return useCatalogMutation(
    (a: { productId: string; variant: NewVariant }) => addVariant(storeId, a),
    "settled",
  );
}
