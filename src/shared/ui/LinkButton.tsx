import type { VariantProps } from "class-variance-authority";
import { Link, type LinkProps } from "react-router";
import { cn } from "@/shared/lib/utils";
import { buttonStyles } from "./buttonStyles";

export function LinkButton({
  variant,
  className,
  ...rest
}: LinkProps & VariantProps<typeof buttonStyles>) {
  return (
    <Link className={cn(buttonStyles({ variant }), className)} {...rest} />
  );
}
