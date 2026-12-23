import { ChevronDown } from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { cn } from "@/shared/lib/utils";
import { buttonStyles } from "./buttonStyles";

export type DropdownItem = {
  label: string;
  ariaLabel?: string;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
};

// Action menu (button + list of actions). For choosing a value use the native Select.
// Closes on Escape (focus returns to the trigger), outside click, or after an item is chosen.
export function Dropdown({
  label,
  ariaLabel,
  items,
  align = "start",
  icon,
}: {
  label: string;
  ariaLabel?: string;
  items: readonly DropdownItem[];
  align?: "start" | "end";
  icon?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) =>
      !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", away);
    root.current
      ?.querySelector<HTMLElement>("[role=menuitem]:not(:disabled)")
      ?.focus();
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      setOpen(false);
      trigger.current?.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const enabled = [
        ...(root.current?.querySelectorAll<HTMLElement>(
          "[role=menuitem]:not(:disabled)",
        ) ?? []),
      ];
      const i = enabled.indexOf(document.activeElement as HTMLElement);
      enabled[
        (i + (e.key === "ArrowDown" ? 1 : -1) + enabled.length) % enabled.length
      ]?.focus();
    }
  }

  return (
    <div ref={root} className="relative inline-block" onKeyDown={onKeyDown}>
      <button
        ref={trigger}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
        className={buttonStyles({ variant: "secondary" })}
      >
        {icon}
        {label}
        <ChevronDown
          className={cn("size-4 transition", open && "rotate-180")}
          aria-hidden
        />
      </button>
      {open && (
        <ul
          id={menuId}
          role="menu"
          aria-label={ariaLabel ?? label}
          className={cn(
            "shadow-ambient absolute z-30 mt-2 min-w-48 rounded-lg border border-border/40 bg-popover p-1 text-popover-foreground",
            align === "end" ? "right-0" : "left-0",
          )}
        >
          {items.map((item) => (
            <li key={item.label} role="none">
              <button
                type="button"
                role="menuitem"
                disabled={item.disabled}
                onClick={() => (
                  setOpen(false),
                  trigger.current?.focus(),
                  item.onSelect()
                )}
                className={cn(
                  "flex min-h-11 w-full items-center rounded-md px-3 text-left text-sm font-medium hover:bg-accent focus-visible:bg-accent focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40",
                  item.destructive && "text-destructive",
                )}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
