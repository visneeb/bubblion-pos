import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { supabase } from "@/shared/lib/supabase";

// Display titles (Booth Lead, ...) are not roles: only owner and seller exist.
export const profileSchema = z.object({
  id: z.string(),
  display_name: z.string(),
  role: z.enum(["owner", "seller"]),
  is_active: z.boolean(),
});
export type Profile = z.infer<typeof profileSchema>;

// RLS returns no row for a deactivated user, so null means "not an active seller".
export function useProfile(userId: string) {
  return useQuery({
    queryKey: ["profile", userId],
    queryFn: async (): Promise<Profile | null> => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, display_name, role, is_active")
        .eq("id", userId)
        .maybeSingle();
      if (error) throw error;
      return data ? profileSchema.parse(data) : null;
    },
  });
}
