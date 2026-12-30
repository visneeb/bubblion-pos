import { useMutation, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { supabase } from "@/shared/lib/supabase";
import { myStoresKey } from "./useMyStores";

const createdSchema = z.object({ store_id: z.string(), name: z.string() });

/** Opens a new Store with the caller as its first Owner (create_store). Resolves to the new store id. */
export function useCreateStore(userId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => {
      const { data, error } = await supabase.rpc("create_store", { p_name: name });
      if (error) throw error;
      return createdSchema.parse(data).store_id;
    },
    // await the refetch: the gate only lets the user switch to a store it has listed
    onSuccess: () => qc.invalidateQueries({ queryKey: myStoresKey(userId) }),
  });
}
