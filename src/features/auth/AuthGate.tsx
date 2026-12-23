import { Loader2 } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/shared/ui/Button";
import { AuthScreen } from "./AuthScreen";
import { SignInPage } from "./SignInPage";
import { useProfile, type Profile } from "./api/useProfile";
import { useSession } from "./api/useSession";
import { useSignOut } from "./api/useSignOut";

function Loading({ label }: { label: string }) {
  return (
    <AuthScreen>
      <p
        role="status"
        className="flex items-center justify-center gap-2 text-muted-foreground"
      >
        <Loader2 className="size-5 animate-spin" aria-hidden /> {label}
      </p>
    </AuthScreen>
  );
}

function Notice({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action: ReactNode;
}) {
  return (
    <AuthScreen>
      <div className="shadow-ambient space-y-4 rounded-lg border border-border/40 bg-card p-6 text-center">
        <h2 className="text-2xl font-bold">{title}</h2>
        <p className="text-muted-foreground">{body}</p>
        <div className="flex flex-wrap justify-center gap-3">{action}</div>
      </div>
    </AuthScreen>
  );
}

// Nothing below this gate renders without a session AND an active seller profile.
// This is UX only: the real enforcement is RLS and the RPCs in the database.
export function AuthGate({
  children,
}: {
  children: (profile: Profile) => ReactNode;
}) {
  const { session, loading } = useSession();
  if (loading) return <Loading label="Checking session…" />;
  if (!session) return <SignInPage />;
  return <ActiveSeller userId={session.user.id}>{children}</ActiveSeller>;
}

function ActiveSeller({
  userId,
  children,
}: {
  userId: string;
  children: (profile: Profile) => ReactNode;
}) {
  const profile = useProfile(userId);
  const signOut = useSignOut();
  const switchSeller = (
    <Button
      variant="secondary"
      onClick={() => signOut.mutate()}
      disabled={signOut.isPending}
    >
      Switch seller
    </Button>
  );

  if (profile.isPending) return <Loading label="Loading your profile…" />;
  if (profile.isError) {
    return (
      <Notice
        title="Could not load your profile"
        body="Check the connection and try again."
        action={
          <>
            <Button onClick={() => void profile.refetch()}>Try again</Button>
            {switchSeller}
          </>
        }
      />
    );
  }
  if (!profile.data?.is_active) {
    return (
      <Notice
        title="Account not active"
        body="This account cannot use the register. Ask the owner to activate it, or sign in with another account."
        action={switchSeller}
      />
    );
  }
  return <>{children(profile.data)}</>;
}
