import { BookOpen, Wifi, WifiOff } from "lucide-react";
import type { ReactNode } from "react";
import { useOnline } from "@/shared/hooks/useOnline";
import { cn } from "@/shared/lib/utils";
import { ThemeToggle } from "./ThemeToggle";

// Glass navigation bar from the Stitch reference. The status badge is real
// (browser online state); checkout needs a connection, so offline is a warning.
export function AppHeader({ children }: { children?: ReactNode }) {
  const online = useOnline();
  return (
    <header className="glass shadow-ambient mx-auto flex w-full max-w-4xl flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3">
      <div className="flex items-center gap-3">
        <div className="grid size-11 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground shadow-ambient">
          <BookOpen className="size-6" aria-hidden />
        </div>
        <h1 className="text-lg font-bold">Comic Square POS</h1>
      </div>
      <div className="flex items-center gap-2">
        <span
          role="status"
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold",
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
          {online ? "Online" : "Offline"}
        </span>
        {children}
        <ThemeToggle />
      </div>
    </header>
  );
}
