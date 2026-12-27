import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/shared/lib/supabase";
import { myStoresKey } from "./useMyStores";

/** Archive (false) or unarchive (true) a Store. Active Owner of THAT Store only: the database refuses everyone else. */
export function useSetStoreActive(userId: string, storeId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (active: boolean) => {
      const { error } = await supabase.rpc("set_store_active", {
        p_store_id: storeId,
        p_active: active,
      });
      if (error) throw error;
    },
    // my_stores() carries is_active, so the gate re-reads it and the whole app flips read-only / writable
    onSuccess: () => qc.invalidateQueries({ queryKey: myStoresKey(userId) }),
  });
}
