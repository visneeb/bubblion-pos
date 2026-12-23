import { House, Package } from "lucide-react";
import { NavLink, Outlet } from "react-router";
import { cn } from "@/shared/lib/utils";
import { AppHeader } from "@/shared/ui/AppHeader";

// Bottom tabs on phones, side rail from md up (Stitch tablet reference). Only screens that exist are listed.
const ITEMS = [
  { to: "/", label: "Home", icon: House, end: true },
  { to: "/stock", label: "Stock", icon: Package, end: false },
] as const;

export function AppShell() {
  return (
    <div className="min-h-dvh">
      <nav
        aria-label="Main"
        className="glass shadow-ambient fixed inset-x-0 bottom-0 z-20 flex justify-around gap-1 p-2 md:inset-x-auto md:inset-y-0 md:left-0 md:w-24 md:flex-col md:justify-start md:gap-2 md:px-2 md:pt-6"
      >
        {ITEMS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              cn(
                "flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-3 text-xs font-semibold md:flex-none",
                isActive
                  ? "bg-primary-container text-primary-container-foreground"
                  : "text-muted-foreground hover:bg-accent",
              )
            }
          >
            <Icon className="size-6" aria-hidden />
            {label}
          </NavLink>
        ))}
      </nav>
      <div className="flex min-h-dvh flex-col gap-6 p-4 pb-24 sm:p-6 sm:pb-24 md:pb-6 md:pl-28">
        <AppHeader />
        <main className="mx-auto w-full max-w-5xl flex-1">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
