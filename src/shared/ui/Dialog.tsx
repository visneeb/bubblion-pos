import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { useEnter } from "@/shared/hooks/useEnter";
import { cn } from "@/shared/lib/utils";

// Native <dialog>: focus trap, Esc and inert background come from the platform.
// `open` is the source of truth (it may come from the URL); the native close event
// (Esc, backdrop) is reported through onClose only while `open` is still true.
export function Dialog({
  open,
  onClose,
  title,
  children,
  className,
  dismissible = true,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  className?: string;
  /** false: no X, Esc or backdrop close (e.g. a request is in flight). */
  dismissible?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEnter(ref, open, { y: 16, scale: 0.97 });
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={() => openRef.current && onClose()}
      onCancel={(e) => !dismissible && e.preventDefault()}
      onClick={(e) =>
        dismissible && e.target === e.currentTarget && ref.current?.close()
      }
      className={cn(
        "m-auto max-h-[90dvh] w-[min(32rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-border/40 bg-card p-0 text-card-foreground shadow-ambient backdrop:bg-foreground/40",
        className,
      )}
    >
      {open && (
        <div className="space-y-4 p-5">
          <div className="flex items-start justify-between gap-3">
            <h2 className="text-xl font-bold">{title}</h2>
            {dismissible && (
              <button
                type="button"
                onClick={() => ref.current?.close()}
                aria-label="Close"
                className="grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-accent"
              >
                <X className="size-5" aria-hidden />
              </button>
            )}
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}
