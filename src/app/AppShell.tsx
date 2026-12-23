import { useRef } from "react";
import { Outlet, useLocation } from "react-router";
import type { Profile } from "@/features/auth/api/useProfile";
import { useEnter } from "@/shared/hooks/useEnter";
import { AppHeader } from "@/shared/ui/AppHeader";
import { NavBar } from "./NavBar";

// Remounted per route (see key below) so each screen fades in.
function Page() {
  const ref = useRef<HTMLElement>(null);
  useEnter(ref, true, { y: 0, duration: 0.18 });
  return (
    <main ref={ref} className="mx-auto w-full max-w-5xl flex-1">
      <Outlet />
    </main>
  );
}

export function AppShell({ profile }: { profile: Profile }) {
  const { pathname } = useLocation();
  return (
    <div className="min-h-dvh">
      <NavBar profile={profile} />
      <div className="flex min-h-dvh flex-col gap-6 p-4 pb-24 sm:p-6 sm:pb-24 md:pb-6 md:pl-24">
        <AppHeader />
        <Page key={pathname} />
      </div>
    </div>
  );
}
