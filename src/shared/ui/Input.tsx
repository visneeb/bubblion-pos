import type { InputHTMLAttributes } from "react";
import { cn } from "@/shared/lib/utils";

// Inputs stay solid (not glass) so text is legible under bright hall lighting.
export function Input({
  className,
  ...rest
}: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        "min-h-12 w-full rounded-md border border-input bg-muted px-4 text-base text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-ring/40",
        className,
      )}
      {...rest}
    />
  );
}
