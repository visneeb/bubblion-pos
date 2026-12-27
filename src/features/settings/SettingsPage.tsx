import { Navigate } from "react-router";
import type { Profile } from "@/features/auth/api/useProfile";
import { useActiveStore } from "@/shared/lib/activeStore";
import { StoreArchive } from "@/features/stores";
import { canManageQr } from "./domain/qr";
import { QrSettings } from "./QrSettings";

// A seller who types /settings is sent home. This is only a courtesy: the database refuses their writes anyway.
export function SettingsPage({ profile }: { profile: Profile }) {
  // The role that counts is the one in THIS Store (membership), not the legacy global profile role.
  const { role } = useActiveStore();
  if (!canManageQr({ role, is_active: profile.is_active }))
    return <Navigate to="/" replace />;
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Shop settings that only owners can change.
        </p>
      </div>
      <QrSettings />
      <StoreArchive userId={profile.id} />
    </div>
  );
}
