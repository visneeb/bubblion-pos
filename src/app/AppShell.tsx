import { useRef } from "react";
import { Outlet, useLocation } from "react-router";
import type { Profile } from "@/features/auth/api/useProfile";
import { useActiveStore } from "@/shared/lib/activeStore";
import { useEnter } from "@/shared/hooks/useEnter";
import { StoreHeaderSwitch } from "@/features/stores";
import { AppHeader } from "@/shared/ui/AppHeader";
import { NavBar } from "./NavBar";

// Remounted per route (see key below) so each screen fades in.
function Page() {
  const ref = useRef<HTMLElement>(null);
  const { archived } = useActiveStore();
  useEnter(ref, true, { y: 0, duration: 0.18 });
  return (
    <main ref={ref} className="mx-auto w-full max-w-5xl flex-1">
      {/* Archived Store: every button and field below is disabled (a sale already in progress lives in a dialog, outside this). The banner says why; the database refuses the writes regardless. */}
      <fieldset disabled={archived} className="m-0 min-w-0 border-0 p-0">
        <Outlet />
      </fieldset>
    </main>
  );
}

export function AppShell({ profile }: { profile: Profile }) {
  const { pathname } = useLocation();
  return (
    <div className="min-h-dvh">
      <NavBar profile={profile} />
      <div className="flex min-h-dvh flex-col gap-6 p-4 pb-24 sm:p-6 sm:pb-24 md:pb-6 md:pl-24">
        <AppHeader>
          <StoreHeaderSwitch />
        </AppHeader>
        <Page key={pathname} />
      </div>
    </div>
  );
}
