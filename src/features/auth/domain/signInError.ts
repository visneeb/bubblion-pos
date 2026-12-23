// Structural subset of Supabase's AuthError, so this stays pure and testable.
type AuthErrorLike = { code?: string; status?: number; name?: string };

// Never reveal whether an email exists: wrong email and wrong password read the same.
export function signInErrorMessage(error: AuthErrorLike): string {
  if (error.code === "invalid_credentials")
    return "Email or password is incorrect.";
  if (error.code === "over_request_rate_limit")
    return "Too many attempts. Wait a minute and try again.";
  if (error.code === "email_not_confirmed")
    return "This account is not ready yet. Ask the owner.";
  if (error.name === "AuthRetryableFetchError" || error.status === 0) {
    return "Cannot reach the server. Check the connection and try again.";
  }
  return "Could not sign in. Try again.";
}
