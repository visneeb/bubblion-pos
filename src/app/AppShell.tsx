import { Outlet } from "react-router";
import type { Profile } from "@/features/auth/api/useProfile";
import { AppHeader } from "@/shared/ui/AppHeader";
import { NavBar } from "./NavBar";

export function AppShell({ profile }: { profile: Profile }) {
  return (
    <div className="min-h-dvh">
      <NavBar profile={profile} />
      <div className="flex min-h-dvh flex-col gap-6 p-4 pb-24 sm:p-6 sm:pb-24 md:pb-6 md:pl-24">
        <AppHeader />
        <main className="mx-auto w-full max-w-5xl flex-1">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
