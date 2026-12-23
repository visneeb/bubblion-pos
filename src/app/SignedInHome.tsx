import type { Profile } from "@/features/auth/api/useProfile";

// M2 placeholder: proves the session end to end. The register replaces it in M4.
// Account details and Switch seller live in the nav's account menu.
export function SignedInHome({ profile }: { profile: Profile }) {
  return (
    <section className="shadow-ambient mx-auto w-full max-w-md space-y-2 rounded-lg border border-border/40 bg-card p-6">
      <h2 className="text-lg font-bold">Hi, {profile.display_name}</h2>
      <p className="text-sm text-muted-foreground">
        Signed in on this device. The register arrives in a later milestone.
      </p>
    </section>
  );
}
