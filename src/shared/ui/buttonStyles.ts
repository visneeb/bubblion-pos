import { cva } from "class-variance-authority";

// Pill buttons, 44px minimum touch target (design system). Shared by Button and LinkButton.
export const buttonStyles = cva(
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-6 text-sm font-semibold transition duration-100 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-40",
  {
    variants: {
      variant: {
        primary:
          "bg-primary text-primary-foreground shadow-ambient hover:opacity-90",
        secondary: "bg-secondary text-secondary-foreground hover:opacity-90",
      },
    },
    defaultVariants: { variant: "primary" },
  },
);
