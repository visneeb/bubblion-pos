import { Store } from "lucide-react";
import { Navigate } from "react-router";
import type { Profile } from "@/features/auth/api/useProfile";
import { useActiveStore } from "@/shared/lib/activeStore";
import { MembersSection } from "@/features/members";
import { StoreArchive } from "@/features/stores";
import { canManageQr } from "./domain/qr";
import { QrSettings } from "./QrSettings";

// A seller who types /settings is sent home. This is only a courtesy: the database refuses their writes anyway.
export function SettingsPage({ profile }: { profile: Profile }) {
  // The role that counts is the one in THIS Store (membership), not the legacy global profile role.
  const { role, name, archived } = useActiveStore();
  if (!canManageQr({ role, is_active: profile.is_active }))
    return <Navigate to="/" replace />;
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3 rounded-md bg-accent/50 p-4">
        <span className="grid size-12 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground">
          <Store className="size-6" aria-hidden />
        </span>
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-bold">
            {name}
            <span
              className={`rounded-full px-2 py-0.5 text-xs font-semibold ${archived ? "bg-destructive/15 text-destructive" : "bg-primary/15 text-primary"}`}
            >
              {archived ? "Archived" : "Active"}
            </span>
          </h1>
          <p className="text-sm text-muted-foreground">Settings that only owners can change.</p>
        </div>
      </div>
      <QrSettings />
      <MembersSection userId={profile.id} />
      <StoreArchive userId={profile.id} />
    </div>
  );
}
