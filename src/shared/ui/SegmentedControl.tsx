import { cn } from "@/shared/lib/utils";

// Pill group for exclusive choices (filters, Add/Remove/Set). Buttons with aria-pressed, 44px targets.
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0 scrollbar-none",
        className,
      )}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={cn(
            "min-h-11 shrink-0 rounded-full px-4 text-sm font-semibold transition duration-100 focus-visible:outline-2 focus-visible:outline-offset-2",
            o.value === value
              ? "bg-primary-container text-primary-container-foreground"
              : "border border-border/40 bg-card text-muted-foreground hover:bg-accent",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
