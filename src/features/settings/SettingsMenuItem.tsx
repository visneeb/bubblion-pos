import { Settings } from "lucide-react";
import { Link } from "react-router";
import type { Profile } from "@/features/auth/api/useProfile";
import { cn } from "@/shared/lib/utils";
import { menuItem } from "@/shared/ui/menuStyles";
import { canManageQr } from "./domain/qr";

/** Account-menu entry; renders nothing for sellers. */
export function SettingsMenuItem({
  profile,
  onNavigate,
}: {
  profile: Profile;
  onNavigate?: () => void;
}) {
  if (!canManageQr(profile)) return null;
  return (
    <Link
      to="/settings"
      role="menuitem"
      onClick={onNavigate}
      className={cn(menuItem, "justify-start font-medium")}
    >
      <Settings className="size-4" aria-hidden /> Settings
    </Link>
  );
}
