import { LogOut } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { Profile } from "@/features/auth/api/useProfile";
import { useSignOut } from "@/features/auth/api/useSignOut";
import { SettingsMenuItem } from "@/features/settings";
import { StoreSwitcher } from "@/features/stores";
import { useActiveStore } from "@/shared/lib/activeStore";
import { useEnter } from "@/shared/hooks/useEnter";
import { cn } from "@/shared/lib/utils";
import { menuItem, menuPanel } from "@/shared/ui/menuStyles";

// Who is signed in + Switch seller, as a nav item. The panel opens up on phones (bottom tabs) and to the side on the rail.
export function AccountMenu({ profile }: { profile: Profile }) {
  const signOut = useSignOut();
  // The role shown is the one in the active Store (membership), not the legacy global profile role.
  const { role } = useActiveStore();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const panel = useRef<HTMLDivElement>(null);
  useEnter(panel, open, { y: 6, scale: 0.98 });
  const initial = profile.display_name.slice(0, 1).toUpperCase();

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) =>
      !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", away);
    root.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      setOpen(false);
      trigger.current?.focus();
    }
  }

  return (
    <div
      ref={root}
      className="relative flex md:flex-col md:border-t md:border-border/40 md:pt-3"
      onKeyDown={onKeyDown}
    >
      <button
        ref={trigger}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Account: ${profile.display_name}`}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "flex min-h-13 w-full flex-col items-center justify-center gap-1 rounded-lg text-xs font-medium hover:bg-accent md:min-h-0 md:hover:bg-transparent",
          open ? "bg-accent" : "text-muted-foreground",
        )}
      >
        <span
          aria-hidden
          className="grid size-6 place-items-center rounded-full bg-tertiary-container text-xs font-bold text-tertiary-container-foreground shadow-sm md:size-11 md:text-base"
        >
          {initial}
        </span>
        <span className="md:hidden">Account</span>
        <span className="hidden max-w-full truncate md:inline">
          {profile.display_name}
        </span>
      </button>
      {open && (
        <div
          ref={panel}
          id={menuId}
          role="menu"
          aria-label="Account"
          className={cn(
            menuPanel,
            "absolute bottom-full right-0 mb-2 max-h-[70dvh] w-64 max-w-[calc(100vw-1rem)] overflow-y-auto p-2 md:bottom-0 md:left-full md:right-auto md:mb-0 md:ml-3",
          )}
        >
          <div className="px-3 py-2">
            <p className="truncate font-bold">{profile.display_name}</p>
            <span
              className={cn(
                "mt-1 inline-block rounded-full px-3 py-0.5 text-xs font-semibold",
                role === "owner"
                  ? "bg-tertiary text-tertiary-foreground"
                  : "bg-secondary text-secondary-foreground",
              )}
            >
              {role === "owner" ? "Owner" : "Seller"}
            </span>
          </div>
          <StoreSwitcher onDone={() => setOpen(false)} />
          <SettingsMenuItem
            profile={profile}
            onNavigate={() => setOpen(false)}
          />
          <button
            type="button"
            role="menuitem"
            disabled={signOut.isPending}
            onClick={() => signOut.mutate()}
            className={cn(menuItem, "justify-start font-medium")}
          >
            <LogOut className="size-4" aria-hidden /> Switch seller
          </button>
        </div>
      )}
    </div>
  );
}
