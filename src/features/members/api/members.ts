import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { myStoresKey } from "@/features/stores/api/useMyStores";
import { useActiveStore } from "@/shared/lib/activeStore";
import { supabase } from "@/shared/lib/supabase";
import { parseMembers, type Member, type MemberChange, type MemberRole } from "../domain/members";

export const membersKey = (storeId: string) => ["members", storeId] as const;

/** Owner-only read of this Store's memberships (store_members has no client grants; the RPC is the only way). */
export function useStoreMembers() {
  const { storeId } = useActiveStore();
  return useQuery({
    queryKey: membersKey(storeId),
    queryFn: async (): Promise<Member[]> => {
      const { data, error } = await supabase.rpc("list_store_members", {
        p_store_id: storeId,
      });
      if (error) throw error;
      return parseMembers(data);
    },
  });
}

/** Change one member's role and/or active flag. The database refuses what it must (FORBIDDEN, LAST_OWNER, STORE_ARCHIVED). */
export function useUpdateMember(selfId: string) {
  const { storeId } = useActiveStore();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, change }: { userId: string; change: MemberChange }) => {
      const { error } = await supabase.rpc("update_store_member", {
        p_store_id: storeId,
        p_user_id: userId,
        p_role: change.role,
        p_active: change.active,
      });
      if (error) throw error;
    },
    onSettled: async (_d, _e, vars) => {
      await qc.invalidateQueries({ queryKey: membersKey(storeId) });
      // changing your own role / access: the gate re-reads my_stores() and moves you off this page
      if (vars.userId === selfId) await qc.invalidateQueries({ queryKey: myStoresKey(selfId) });
    },
  });
}

/** Add an EXISTING login to this Store by email (no account is created). NOT_FOUND = no such login. */
export function useAddMember() {
  const { storeId } = useActiveStore();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ email, role }: { email: string; role: MemberRole }) => {
      const { error } = await supabase.rpc("add_store_member_by_email", {
        p_store_id: storeId,
        p_email: email,
        p_role: role,
      });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: membersKey(storeId) }),
  });
}

export const SUGGEST_MIN = 3;

/** Up to 5 existing logins whose email starts with `prefix` (not already members). Owner-only RPC. */
export function useEmailSuggestions(prefix: string) {
  const { storeId } = useActiveStore();
  const p = prefix.trim();
  return useQuery({
    queryKey: ["member-suggest", storeId, p.toLowerCase()],
    enabled: p.length >= SUGGEST_MIN,
    queryFn: async (): Promise<string[]> => {
      const { data, error } = await supabase.rpc("suggest_member_emails", { p_store_id: storeId, p_prefix: p });
      if (error) throw error;
      return (data ?? []).map((r) => r.email);
    },
  });
}
