import type { SelectHTMLAttributes } from "react";
import { cn } from "@/shared/lib/utils";

// Native <select>, styled like Input (solid, 48px).
export function Select({
  className,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={cn(
        "min-h-12 w-full rounded-md border border-input bg-muted px-4 text-base text-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-ring/40",
        className,
      )}
      {...rest}
    />
  );
}
