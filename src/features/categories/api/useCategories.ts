import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CATALOG_KEY } from "@/shared/lib/catalogKeys";
import type { Tables } from "@/shared/lib/database.types";
import { supabase } from "@/shared/lib/supabase";

export type Category = Pick<Tables<"categories">, "id" | "name" | "is_active">;

export const CATEGORIES_KEY = [...CATALOG_KEY, "categories"] as const;

// Inactive categories are included: management lists them, pickers filter them.
export function useCategories() {
  return useQuery({
    queryKey: CATEGORIES_KEY,
    queryFn: async (): Promise<Category[]> => {
      const { data, error } = await supabase
        .from("categories")
        .select("id, name, is_active")
        .order("name");
      if (error) throw error;
      return data;
    },
  });
}

export function useCreateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => {
      const { error } = await supabase.from("categories").insert({ name });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: CATALOG_KEY }),
  });
}

// An update that matches no row (RLS hides it from an inactive seller) is not a success.
export function useUpdateCategory() {
  const qc = useQueryClient();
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
        .select("id");
      if (error) throw error;
      if (data.length === 0) throw { message: "NOT_SAVED" };
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: CATALOG_KEY }),
  });
}
