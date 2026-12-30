import { ImagePlus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useOnline } from "@/shared/hooks/useOnline";
import { catalogErrorMessage } from "@/shared/lib/catalogError";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/Button";
import { useImageActions } from "./api/useImages";
import { effectiveImagePath, type ImageKind } from "./domain/image";
import type { PreparedImage } from "./domain/imageProcessing";
import { ProductImage } from "./ProductImage";
import { usePendingImage } from "./usePendingImage";

type Step = "uploading" | "saving";

// Two modes:
//  * saved (owner given): Choose -> preview -> Save photo uploads and attaches. Remove clears the saved image.
//  * deferred (no owner, create form): Choose -> preview only; the parent uploads after the row exists.
// Choosing never uploads. Cancel and leaving the page discard the preview and send nothing.
export function ImageField({
  label,
  owner,
  savedPath = null,
  inheritedPath = null,
  onPendingChange,
  size = "lg",
}: {
  label: string;
  owner?: { kind: ImageKind; id: string };
  savedPath?: string | null;
  /** Image shown when this field has none of its own (a variant shows its product's image). */
  inheritedPath?: string | null;
  onPendingChange?: (image: PreparedImage | null) => void;
  size?: "lg" | "sm";
}) {
  const online = useOnline();
  const pending = usePendingImage();
  const actions = useImageActions(owner?.kind ?? "product", owner?.id ?? "");
  const input = useRef<HTMLInputElement>(null);
  const token = useRef({ cancelled: false });
  const [step, setStep] = useState<Step | null>(null);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const saving = step !== null;
  const busy = pending.preparing || saving;

  // Leaving the page mid-upload counts as a cancel: a late upload result will be removed, not attached.
  useEffect(() => {
    const t = token.current;
    return () => {
      t.cancelled = true;
    };
  }, []);
  const notify = useRef(onPendingChange);
  useEffect(() => {
    notify.current = onPendingChange;
  });
  useEffect(() => notify.current?.(pending.image), [pending.image]);

  const shownPath = effectiveImagePath(
    { image_path: savedPath },
    { image_path: inheritedPath },
  );
  const usingInherited =
    !pending.preview && !savedPath && inheritedPath !== null;
  const dim = size === "lg" ? "size-24" : "size-20";

  function cancel() {
    token.current.cancelled = true; // an in-flight upload is dropped when it settles
    pending.drop();
    setStep(null);
    setError(undefined);
  }

  async function save() {
    if (!pending.image) return;
    token.current = { cancelled: false };
    const mine = token.current;
    setError(undefined);
    setNotice(undefined);
    try {
      const out = await actions.save(pending.image, savedPath, {
        isCancelled: () => mine.cancelled,
        onStep: (s) => !mine.cancelled && setStep(s),
      });
      if (out.status === "saved") {
        pending.drop();
        setNotice(
          out.cleanupFailed
            ? "Photo saved. The old file could not be removed; the owner can clean it up later."
            : "Photo saved",
        );
      }
    } catch (e) {
      if (!mine.cancelled) setError(catalogErrorMessage(e));
    } finally {
      setStep(null);
    }
  }

  async function remove() {
    if (!savedPath) return;
    setError(undefined);
    setNotice(undefined);
    setStep("saving");
    try {
      const out = await actions.remove(savedPath);
      setNotice(
        out.cleanupFailed
          ? "Photo removed. The old file could not be deleted; the owner can clean it up later."
          : "Photo removed",
      );
    } catch (e) {
      setError(catalogErrorMessage(e));
    } finally {
      setStep(null);
    }
  }

  const status = pending.preparing
    ? "Preparing…"
    : step === "uploading"
      ? "Uploading…"
      : step === "saving"
        ? "Saving…"
        : null;
  const hasAny = Boolean(pending.image ?? savedPath);

  return (
    <div className="flex items-start gap-3">
      <ProductImage
        src={pending.preview}
        path={pending.preview ? null : shownPath}
        alt={pending.preview || shownPath ? `${label} preview` : ""}
        className={cn(dim, usingInherited && "opacity-60")}
      />
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-sm font-semibold">{label}</p>
        {usingInherited && (
          <p className="text-xs text-muted-foreground">
            Using the product photo
          </p>
        )}
        <input
          ref={input}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          aria-label={`${label} file`}
          tabIndex={-1}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = ""; // allow choosing the same file again
            if (file) {
              setNotice(undefined);
              void pending.choose(file);
            }
          }}
        />
        <div className="flex flex-wrap gap-2">
          {!saving && (
            <Button
              variant="secondary"
              disabled={!online || pending.preparing}
              onClick={() => input.current?.click()}
              aria-label={`${hasAny ? "Replace" : "Choose"} ${label.toLowerCase()}`}
            >
              <ImagePlus className="size-4" aria-hidden />
              {hasAny ? "Replace" : "Choose photo"}
            </Button>
          )}
          {owner && pending.image && (
            <Button
              onClick={() => void save()}
              disabled={!online || saving}
              aria-label={`Save ${label.toLowerCase()}`}
            >
              Save photo
            </Button>
          )}
          {pending.image && (
            <Button
              variant="secondary"
              onClick={cancel}
              disabled={step === "saving"}
              aria-label={`Cancel ${label.toLowerCase()}`}
            >
              Cancel
            </Button>
          )}
          {!pending.image && savedPath && owner && !busy && (
            <Button
              variant="secondary"
              disabled={!online}
              onClick={() => void remove()}
              aria-label={`Remove ${label.toLowerCase()}`}
            >
              <Trash2 className="size-4" aria-hidden /> Remove
            </Button>
          )}
        </div>
        {!owner && pending.image && (
          <p className="text-xs text-muted-foreground">
            Uploads when you save the product.
          </p>
        )}
        {status && (
          <p
            role="status"
            className="text-sm font-semibold text-muted-foreground"
          >
            {status}
          </p>
        )}
        {notice && !busy && (
          <p role="status" className="text-sm font-semibold text-success">
            {notice}
          </p>
        )}
        {(error ?? pending.error) && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {error ?? pending.error}
            {error && pending.image && (
              <>
                {" "}
                <button
                  type="button"
                  className="font-semibold underline"
                  onClick={() => void save()}
                >
                  Retry
                </button>
              </>
            )}
          </p>
        )}
      </div>
    </div>
  );
}
