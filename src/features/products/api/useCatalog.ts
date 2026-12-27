import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { adjustStock } from "@/features/inventory";
import { CATALOG_KEY } from "@/shared/lib/catalogKeys";
import { supabase } from "@/shared/lib/supabase";
import {
  buildCreateProductArgs,
  type NewProduct,
  type NewVariant,
} from "../domain/forms";
import type { CatalogProduct } from "../domain/catalog";

const PRODUCTS_KEY = [...CATALOG_KEY, "products"] as const;

// One query for the whole catalogue (booth scale). Realtime later only invalidates this key.
export function useCatalog() {
  return useQuery({
    queryKey: PRODUCTS_KEY,
    queryFn: async (): Promise<CatalogProduct[]> => {
      const { data, error } = await supabase
        .from("products")
        .select(
          // Hints name the store-scoped composite keys: each pair of tables has two keys since M6B-2, which makes a bare embed ambiguous (PGRST201).
          "id, name, description, is_active, category_id, image_path, categories!products_store_category_fkey(id, name, is_active), product_variants!product_variants_store_product_fkey(id, name, sku, price_satang, stock, is_active, image_path)",
        )
        .order("name")
        .order("created_at", { referencedTable: "product_variants" });
      if (error) throw error;
      return data.map(({ categories, product_variants, ...p }) => ({
        ...p,
        category: categories,
        variants: product_variants,
      }));
    },
  });
}

function useCatalogMutation<A, R>(
  fn: (args: A) => Promise<R>,
  settle: "success" | "settled" = "success",
) {
  const qc = useQueryClient();
  const invalidate = () => qc.invalidateQueries({ queryKey: CATALOG_KEY });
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

export function useCreateProduct() {
  return useCatalogMutation(
    async (args: { product: NewProduct; variants: readonly NewVariant[] }) => {
      const { data, error } = await supabase.rpc(
        "create_product",
        buildCreateProductArgs(args.product, args.variants),
      );
      if (error) throw error;
      return createResult.parse(data);
    },
  );
}

export function useUpdateProduct() {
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
        .select("id");
      if (error) throw error;
      if (data.length === 0) throw NOT_SAVED;
    },
  );
}

export function useSetProductActive() {
  return useCatalogMutation(async (a: { id: string; active: boolean }) => {
    const { error } = await supabase.rpc("set_product_active", {
      p_product_id: a.id,
      p_active: a.active,
    });
    if (error) throw error;
  });
}

export function useUpdateVariant() {
  return useCatalogMutation(
    async (a: { id: string; name: string; sku: string; price: number }) => {
      const { data, error } = await supabase
        .from("product_variants")
        .update({ name: a.name, sku: a.sku, price_satang: a.price })
        .eq("id", a.id)
        .select("id");
      if (error) throw error;
      if (data.length === 0) throw NOT_SAVED;
    },
  );
}

export function useSetVariantActive() {
  return useCatalogMutation(async (a: { id: string; active: boolean }) => {
    const { error } = await supabase.rpc("set_variant_active", {
      p_variant_id: a.id,
      p_active: a.active,
    });
    if (error) throw error;
  });
}

// Two steps: the variant is inserted with stock 0 (stock is not directly writable), then the starting
// stock goes through adjust_stock so it is audited. If step 2 fails the variant exists at 0: say so.
// Refresh in every case so the new variant shows up.
export function useAddVariant() {
  return useCatalogMutation(
    async (a: { productId: string; variant: NewVariant }) => {
      const { data, error } = await supabase
        .from("product_variants")
        .insert({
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
            variantId: data.id,
            mode: "add",
            quantity: a.variant.stock,
            reason: "Initial stock",
          });
        } catch {
          throw { message: "STOCK_NOT_SET" };
        }
      }
    },
    "settled",
  );
}
