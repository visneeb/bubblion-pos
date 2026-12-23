import { useMutation } from "@tanstack/react-query";
import { supabase } from "@/shared/lib/supabase";
import { signInErrorMessage } from "../domain/signInError";
import { signInSchema } from "../domain/signInSchema";

// Resolves to void; rejects with a user-presentable Error (message is safe to show).
export function useSignIn() {
  return useMutation({
    mutationFn: async (input: { email: unknown; password: unknown }) => {
      const parsed = signInSchema.safeParse(input);
      if (!parsed.success)
        throw new Error(parsed.error.issues[0]?.message ?? "Check the form.");
      const { error } = await supabase.auth.signInWithPassword(parsed.data);
      if (error) throw new Error(signInErrorMessage(error));
    },
  });
}
