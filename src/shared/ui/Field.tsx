import type { ReactNode } from "react";
import { cn } from "@/shared/lib/utils";

// The wrapping <label> names the control for assistive tech; no ids to keep in sync.
export function Field({
  label,
  error,
  hint,
  className,
  children,
}: {
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={cn("flex flex-col gap-1.5", className)}>
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && !error && (
        <span className="text-xs text-muted-foreground">{hint}</span>
      )}
      {error && (
        <span role="alert" className="text-sm font-medium text-destructive">
          {error}
        </span>
      )}
    </label>
  );
}
