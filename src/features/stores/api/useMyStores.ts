import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/shared/lib/supabase";
import { parseMyStores, type MyStore } from "../domain/stores";

export const myStoresKey = (userId: string) => ["my-stores", userId] as const;

/** The user's active Store memberships. Re-read on focus (default), so a revoked membership drops out. */
export function useMyStores(userId: string) {
  return useQuery({
    queryKey: myStoresKey(userId),
    queryFn: async (): Promise<MyStore[]> => {
      const { data, error } = await supabase.rpc("my_stores");
      if (error) throw error;
      return parseMyStores(data);
    },
  });
}
