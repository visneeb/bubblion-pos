import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { useActiveStore } from "@/shared/lib/activeStore";
import { catalogKey } from "@/shared/lib/catalogKeys";
import { supabase } from "@/shared/lib/supabase";
import type { AdjustMode } from "../domain/adjust";
import { HISTORY_LIMIT } from "../domain/movement";

const adjustResult = z.object({
  variant_id: z.string(),
  stock: z.number().int(),
});

/** The only way stock changes by hand: row-locked, reason required, never negative (database enforced). */
export async function adjustStock(args: {
  storeId: string;
  variantId: string;
  mode: AdjustMode;
  quantity: number;
  reason: string;
}) {
  const { data, error } = await supabase.rpc("adjust_stock", {
    p_store_id: args.storeId,
    p_variant_id: args.variantId,
    p_mode: args.mode,
    p_quantity: args.quantity,
    p_reason: args.reason,
  });
  if (error) throw error;
  return adjustResult.parse(data);
}

export function useAdjustStock() {
  const qc = useQueryClient();
  const { storeId } = useActiveStore();
  return useMutation({
    mutationFn: (a: Omit<Parameters<typeof adjustStock>[0], "storeId">) =>
      adjustStock({ ...a, storeId }),
    onSuccess: () => qc.invalidateQueries({ queryKey: catalogKey(storeId) }),
  });
}

export type VariantHeader = {
  id: string;
  name: string;
  sku: string;
  stock: number;
  is_active: boolean;
  product_name: string;
};

export function useVariantHeader(variantId: string) {
  const { storeId } = useActiveStore();
  return useQuery({
    queryKey: [...catalogKey(storeId), "variant", variantId],
    queryFn: async (): Promise<VariantHeader | null> => {
      const { data, error } = await supabase
        .from("product_variants")
        // The hint names the store-scoped composite key: products and variants are linked by two keys since M6B-2.
        .select(
          "id, name, sku, stock, is_active, products!product_variants_store_product_fkey(name)",
        )
        .eq("id", variantId)
        .eq("store_id", storeId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return null;
      const { products, ...v } = data;
      return { ...v, product_name: products?.name ?? "" };
    },
  });
}

export type Movement = {
  id: string;
  type: string;
  delta: number;
  stock_before: number;
  stock_after: number;
  reason: string | null;
  created_at: string;
  performer: string;
};

// Latest 50 only, newest first (id breaks timestamp ties). Full pagination is deferred.
export function useStockMovements(variantId: string) {
  const { storeId } = useActiveStore();
  return useQuery({
    queryKey: [...catalogKey(storeId), "movements", variantId],
    queryFn: async (): Promise<Movement[]> => {
      const { data, error } = await supabase
        .from("stock_movements")
        .select(
          "id, type, delta, stock_before, stock_after, reason, created_at, profiles(display_name)",
        )
        .eq("variant_id", variantId)
        .eq("store_id", storeId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(HISTORY_LIMIT);
      if (error) throw error;
      return data.map(({ profiles, ...m }) => ({
        ...m,
        performer: profiles?.display_name ?? "Unknown",
      }));
    },
  });
}
