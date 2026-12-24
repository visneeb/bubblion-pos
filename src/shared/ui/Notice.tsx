import { WifiOff } from "lucide-react";
import type { ReactNode } from "react";
import { useOnline } from "@/shared/hooks/useOnline";
import { Button } from "./Button";

/** Inline error with an optional retry. */
export function ErrorNotice({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-destructive-container/30 p-4 text-sm font-medium"
    >
      <span>{message}</span>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

/** Shown while offline: every write in the catalog is disabled then (no offline queue). */
export function OfflineNotice({
  message = "Offline. Changes are disabled until the connection is back.",
}: {
  message?: string;
} = {}): ReactNode {
  const online = useOnline();
  if (online) return null;
  return (
    <p
      role="status"
      className="flex items-center gap-2 rounded-md bg-warning-container p-3 text-sm font-medium text-warning-container-foreground"
    >
      <WifiOff className="size-4 shrink-0" aria-hidden /> {message}
    </p>
  );
}
