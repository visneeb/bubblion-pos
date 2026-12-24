import { ImagePlus, QrCode, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePendingImage } from "@/features/products";
import { useOnline } from "@/shared/hooks/useOnline";
import { catalogErrorMessage } from "@/shared/lib/catalogError";
import { Button } from "@/shared/ui/Button";
import { Dialog } from "@/shared/ui/Dialog";
import { EmptyState } from "@/shared/ui/EmptyState";
import { ErrorNotice, OfflineNotice } from "@/shared/ui/Notice";
import { Skeleton } from "@/shared/ui/Skeleton";
import { qrPath } from "@/features/cart";
import { useQrActions, useQrPreview, useQrSetting } from "./api/qr";
import {
  QR_ACCEPT,
  QR_EMPTY_BODY,
  QR_INVALID_MESSAGE,
  QR_LOAD_ERROR,
  QR_SAVE_WARNING,
  QR_SOURCE_TYPES,
} from "./domain/qr";

type Step = "uploading" | "saving" | "removing";

// Owner-only. Choose -> local preview -> Save uploads a new immutable object, then compare-and-sets the setting,
// then deletes the old object. Choosing never uploads. Leaving the page mid-upload drops the late result.
export function QrSettings() {
  const online = useOnline();
  const setting = useQrSetting();
  const path = setting.data?.path ?? null;
  const kind = path === null ? "missing" : qrPath(path).kind;
  const preview = useQrPreview(path);
  const actions = useQrActions();
  const pending = usePendingImage(QR_SOURCE_TYPES);
  const input = useRef<HTMLInputElement>(null);
  const token = useRef({ cancelled: false });
  const [step, setStep] = useState<Step | null>(null);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [imageFailed, setImageFailed] = useState<string | null>(null);
  const busy = step !== null || pending.preparing;

  useEffect(() => {
    const t = token.current;
    return () => {
      t.cancelled = true;
    };
  }, []);

  function cancel() {
    token.current.cancelled = true;
    pending.drop();
    setStep(null);
    setError(undefined);
  }

  async function save() {
    if (!pending.image || !setting.isSuccess) return;
    token.current = { cancelled: false };
    const mine = token.current;
    setError(undefined);
    setNotice(undefined);
    try {
      const out = await actions.save(pending.image, path, {
        isCancelled: () => mine.cancelled,
        onStep: (s) => !mine.cancelled && setStep(s),
      });
      if (out.status === "saved") {
        pending.drop();
        setNotice(
          out.cleanupFailed
            ? "QR saved. The old file could not be deleted; it is no longer used."
            : "QR saved. PromptPay checkout now uses it.",
        );
      }
    } catch (e) {
      if (!mine.cancelled) setError(catalogErrorMessage(e));
    } finally {
      setStep(null);
    }
  }

  async function remove() {
    if (path === null) return;
    setConfirmRemove(false);
    setError(undefined);
    setNotice(undefined);
    setStep("removing");
    try {
      const out = await actions.remove(path);
      setNotice(
        out.cleanupFailed
          ? "QR removed. The old file could not be deleted; it is no longer used."
          : "QR removed. PromptPay checkout is unavailable until you add a new one.",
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
        : step === "removing"
          ? "Removing…"
          : null;
  const shownUrl = pending.preview ?? (kind === "path" ? preview.data : null);
  const urlBroken = imageFailed !== null && imageFailed === shownUrl;

  return (
    <section
      aria-labelledby="qr-heading"
      className="glass shadow-ambient space-y-4 rounded-xl p-5"
    >
      <div className="space-y-1">
        <h2 id="qr-heading" className="text-lg font-bold">
          PromptPay QR
        </h2>
        <p className="text-sm text-muted-foreground">
          The QR sellers show customers at checkout. Only owners can change it.
        </p>
      </div>
      <OfflineNotice />

      {setting.isPending ? (
        <Skeleton className="aspect-square w-full max-w-72" />
      ) : setting.isError ? (
        <ErrorNotice
          message={QR_LOAD_ERROR}
          onRetry={() => void setting.refetch()}
        />
      ) : (
        <>
          {kind === "missing" && !pending.preview && (
            <EmptyState title="No PromptPay QR yet" body={QR_EMPTY_BODY} />
          )}
          {kind === "invalid" && !pending.preview && (
            <ErrorNotice message={QR_INVALID_MESSAGE} />
          )}
          {(pending.preview || kind === "path") && (
            <div className="space-y-2">
              <p className="text-sm font-semibold">
                {pending.preview ? "New QR (not saved yet)" : "Current QR"}
              </p>
              <div className="grid aspect-square w-full max-w-72 place-items-center overflow-hidden rounded-lg border border-border/40 bg-white">
                {shownUrl && !urlBroken ? (
                  <img
                    src={shownUrl}
                    alt={
                      pending.preview
                        ? "New PromptPay QR preview"
                        : "Current PromptPay QR"
                    }
                    onError={() => setImageFailed(shownUrl)}
                    className="size-full object-contain"
                  />
                ) : preview.isError || urlBroken ? (
                  <div className="space-y-2 p-4 text-center text-sm">
                    <QrCode
                      className="mx-auto size-8 text-muted-foreground"
                      aria-hidden
                    />
                    <p role="alert" className="font-medium text-destructive">
                      Couldn't load the QR image.
                    </p>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setImageFailed(null);
                        void preview.refetch();
                      }}
                    >
                      Try again
                    </Button>
                  </div>
                ) : (
                  <Skeleton className="size-full" />
                )}
              </div>
            </div>
          )}
        </>
      )}

      <input
        ref={input}
        type="file"
        accept={QR_ACCEPT}
        className="sr-only"
        aria-label="QR image file"
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) {
            setNotice(undefined);
            void pending.choose(file);
          }
        }}
      />
      {pending.image && (
        <p className="text-sm text-muted-foreground">{QR_SAVE_WARNING}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {!pending.image && step === null && setting.isSuccess && (
          <Button
            variant="secondary"
            disabled={!online || pending.preparing}
            onClick={() => input.current?.click()}
          >
            <ImagePlus className="size-4" aria-hidden />
            {kind === "missing" ? "Upload QR" : "Replace QR"}
          </Button>
        )}
        {pending.image && (
          <Button onClick={() => void save()} disabled={!online || busy}>
            Save QR
          </Button>
        )}
        {pending.image && (
          <Button
            variant="secondary"
            onClick={cancel}
            disabled={step === "saving"}
          >
            Cancel
          </Button>
        )}
        {!pending.image && path !== null && !busy && (
          <Button
            variant="secondary"
            disabled={!online}
            onClick={() => setConfirmRemove(true)}
          >
            <Trash2 className="size-4" aria-hidden /> Remove QR
          </Button>
        )}
      </div>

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

      <Dialog
        open={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        title="Remove PromptPay QR?"
      >
        <p className="text-sm text-muted-foreground">
          PromptPay checkout will be unavailable until you upload a new QR. Cash
          checkout is not affected.
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={() => setConfirmRemove(false)}>
            Keep QR
          </Button>
          <Button onClick={() => void remove()}>Remove QR</Button>
        </div>
      </Dialog>
    </section>
  );
}
