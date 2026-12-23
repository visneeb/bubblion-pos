import { Check, ChevronDown } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useEnter } from "@/shared/hooks/useEnter";
import { cn } from "@/shared/lib/utils";
import { menuItem, menuItemSelected, menuPanel } from "./menuStyles";

export type SelectOption = {
  value: string;
  label: string;
  /** Small pill after the label, e.g. "Inactive". */
  tag?: string;
  /** Shown but not choosable. */
  disabled?: boolean;
};

// Custom listbox replacing the native OS popup (Lavender Dream select reference).
// "pill" = filter bars, "field" = form fields. Controlled: onChange receives the option value.
export function Select({
  value,
  onChange,
  options,
  placeholder = "",
  variant = "field",
  disabled,
  className,
  "aria-label": ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  options: readonly SelectOption[];
  placeholder?: string;
  variant?: "pill" | "field";
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
}) {
  const [open, setOpen] = useState(false);
  const [up, setUp] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const panel = useRef<HTMLUListElement>(null);
  useEnter(panel, open, { y: up ? 6 : -6, scale: 0.98 });
  const selected = options.find((o) => o.value === value);

  const optionEls = () => [
    ...(root.current?.querySelectorAll<HTMLElement>(
      "[role=option]:not([aria-disabled=true])",
    ) ?? []),
  ];

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) =>
      !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", away);
    const els = optionEls();
    (
      els.find((el) => el.getAttribute("aria-selected") === "true") ?? els[0]
    )?.focus();
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  // Open upward when the menu would run past the dialog (or viewport) bottom and there is more room above.
  function opensUp() {
    const r = root.current?.getBoundingClientRect();
    if (!r) return false;
    const box = root.current?.closest("dialog")?.getBoundingClientRect();
    const below = (box?.bottom ?? window.innerHeight) - r.bottom;
    const above = r.top - (box?.top ?? 0);
    return below < Math.min(256, options.length * 48 + 16) && above > below;
  }

  function choose(o: SelectOption) {
    if (o.disabled) return;
    onChange(o.value);
    setOpen(false);
    trigger.current?.focus();
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape" && open) {
      e.preventDefault();
      e.stopPropagation(); // keep Escape from also closing a surrounding dialog
      setOpen(false);
      trigger.current?.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return (setUp(opensUp()), setOpen(true));
      const els = optionEls();
      const i = els.indexOf(document.activeElement as HTMLElement);
      els[
        (i + (e.key === "ArrowDown" ? 1 : -1) + els.length) % els.length
      ]?.focus();
    }
  }

  return (
    <div ref={root} className={cn("relative", className)} onKeyDown={onKeyDown}>
      <button
        ref={trigger}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => (!open && setUp(opensUp()), setOpen((v) => !v))}
        className={cn(
          "flex min-h-12 w-full items-center justify-between gap-2 border px-4 text-left text-base text-foreground focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60",
          variant === "pill"
            ? "min-h-11 rounded-full bg-muted"
            : "rounded-md bg-muted",
          open
            ? "border-2 border-primary ring-2 ring-primary/20"
            : "border-input hover:border-primary focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20",
        )}
      >
        <span className={cn("truncate", !selected && "text-muted-foreground")}>
          {selected?.label ?? placeholder}
        </span>
        <ChevronDown
          className={cn(
            "size-5 shrink-0 text-muted-foreground transition-transform duration-100",
            open && "rotate-180 text-primary",
          )}
          aria-hidden
        />
      </button>
      {open && (
        <ul
          ref={panel}
          id={listId}
          role="listbox"
          aria-label={ariaLabel}
          className={cn(
            menuPanel,
            "absolute max-h-64 w-full space-y-1 overflow-y-auto",
            up ? "bottom-full mb-2" : "mt-2",
          )}
        >
          {options.map((o) => (
            <li
              key={o.value}
              role="option"
              aria-selected={o.value === value}
              aria-disabled={o.disabled || undefined}
              tabIndex={-1}
              onClick={() => choose(o)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  choose(o);
                }
              }}
              className={cn(
                menuItem,
                "cursor-pointer",
                o.value === value && menuItemSelected,
                o.disabled && "cursor-not-allowed",
              )}
            >
              <span className="truncate">{o.label}</span>
              {o.tag && (
                <span className="rounded-full bg-muted px-3 py-0.5 text-xs font-semibold text-muted-foreground">
                  {o.tag}
                </span>
              )}
              {o.value === value && (
                <Check className="size-4 shrink-0" aria-hidden />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
