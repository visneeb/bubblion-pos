import { Wifi, WifiOff } from "lucide-react";
import type { ReactNode } from "react";
import { useOnline } from "@/shared/hooks/useOnline";
import { cn } from "@/shared/lib/utils";
import { ThemeToggle } from "./ThemeToggle";

// Glass navigation bar from the Stitch reference. The status badge is real
// (browser online state); checkout needs a connection, so offline is a warning.
export function AppHeader({ children }: { children?: ReactNode }) {
  const online = useOnline();
  return (
    <header className="glass shadow-ambient relative z-40 mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3">
      <div className="flex items-center gap-3">
        <img
          src="/logo.png"
          alt=""
          className="size-11 shrink-0 rounded-md object-contain"
        />
        <h1 className="text-lg font-bold">Bubblion POS</h1>
      </div>
      {/* Phones: the store control gets its own full-width row under the logo row */}
      {children && <div className="order-last w-full sm:order-none sm:ml-auto sm:w-auto">{children}</div>}
      <div className="flex items-center gap-2">
        <span
          role="status"
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold sm:px-3",
            online
              ? "bg-success-container text-success-container-foreground"
              : "bg-warning-container text-warning-container-foreground",
          )}
        >
          {online ? (
            <Wifi className="size-3.5" aria-hidden />
          ) : (
            <WifiOff className="size-3.5" aria-hidden />
          )}
          <span className="max-sm:sr-only">{online ? "Online" : "Offline"}</span>
        </span>
        <ThemeToggle />
      </div>
    </header>
  );
}
