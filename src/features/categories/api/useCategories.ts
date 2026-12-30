import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useActiveStore } from "@/shared/lib/activeStore";
import { catalogKey } from "@/shared/lib/catalogKeys";
import type { Tables } from "@/shared/lib/database.types";
import { supabase } from "@/shared/lib/supabase";

export type Category = Pick<Tables<"categories">, "id" | "name" | "is_active">;

export const categoriesKey = (storeId: string) =>
  [...catalogKey(storeId), "categories"] as const;

// Inactive categories are included: management lists them, pickers filter them.
export async function fetchCategories(storeId: string): Promise<Category[]> {
  const { data, error } = await supabase
    .from("categories")
    .select("id, name, is_active")
    .eq("store_id", storeId)
    .order("name");
  if (error) throw error;
  return data;
}

export function useCategories() {
  const { storeId } = useActiveStore();
  return useQuery({
    queryKey: categoriesKey(storeId),
    queryFn: () => fetchCategories(storeId),
  });
}

export async function createCategory(storeId: string, name: string) {
  const { error } = await supabase
    .from("categories")
    .insert({ name, store_id: storeId });
  if (error) throw error;
}

export function useCreateCategory() {
  const qc = useQueryClient();
  const { storeId } = useActiveStore();
  return useMutation({
    mutationFn: (name: string) => createCategory(storeId, name),
    onSuccess: () => qc.invalidateQueries({ queryKey: catalogKey(storeId) }),
  });
}

// An update that matches no row (RLS hides it from an inactive seller) is not a success.
export function useUpdateCategory() {
  const qc = useQueryClient();
  const { storeId } = useActiveStore();
  return useMutation({
    mutationFn: async ({
      id,
      ...patch
    }: {
      id: string;
      name?: string;
      is_active?: boolean;
    }) => {
      const { data, error } = await supabase
        .from("categories")
        .update(patch)
        .eq("id", id)
        .eq("store_id", storeId)
        .select("id");
      if (error) throw error;
      if (data.length === 0) throw { message: "NOT_SAVED" };
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: catalogKey(storeId) }),
  });
}
