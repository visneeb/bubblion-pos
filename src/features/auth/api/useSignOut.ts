import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/shared/lib/supabase";

// Clearing the cache means the next account never sees the previous account's data.
export function useSignOut() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      // scope 'local': sign out this device only; other devices keep their own session.
      const { error } = await supabase.auth.signOut({ scope: "local" });
      if (error) throw error;
    },
    onSettled: () => queryClient.clear(),
  });
}
