import { useEffect, useState } from "react";
import { formatBaht } from "@/shared/lib/money";
import { Button } from "@/shared/ui/Button";
import { Skeleton } from "@/shared/ui/Skeleton";
import {
  QR_ERROR_MESSAGE,
  QR_MISSING_MESSAGE,
  QR_WARNING,
} from "./domain/checkout";

export type QrState =
  | { status: "loading" }
  | { status: "missing" }
  | { status: "invalid" }
  | { status: "error" }
  | { status: "ready"; url: string };

/** Whether the QR image is actually on screen. Only then may the seller confirm payment. */
export type QrImageStatus = "loading" | "ok" | "failed";

const QR_INVALID_MESSAGE =
  "The PromptPay QR setting isn’t valid. Ask the owner to add it again, or take cash instead.";

function Problem({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="space-y-2 rounded-md bg-warning-container p-3 text-sm font-medium text-warning-container-foreground"
    >
      <p>{message}</p>
      {onRetry && (
        <Button variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

// A new signed URL replaces the old one every few minutes; an image that already loaded stays "ok" until
// a load actually fails, so confirmation never flickers off on a routine refresh.
function QrImage({
  url,
  onStatus,
  onReload,
}: {
  url: string;
  onStatus: (s: QrImageStatus) => void;
  onReload: () => void;
}) {
  const [seen, setSeen] = useState<{ url: string; ok: boolean } | null>(null);
  const status: QrImageStatus =
    seen === null
      ? "loading"
      : seen.ok
        ? "ok"
        : seen.url === url
          ? "failed"
          : "loading";
  useEffect(() => onStatus(status), [status, onStatus]);
  if (status === "failed")
    return <Problem message={QR_ERROR_MESSAGE} onRetry={onReload} />;
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[min(16rem,34dvh)] rounded-lg bg-white p-3 shadow-ambient">
      {status === "loading" && <Skeleton className="absolute inset-3" />}
      <img
        src={url}
        alt="PromptPay QR code for the shop"
        onLoad={() => setSeen({ url, ok: true })}
        onError={() => setSeen({ url, ok: false })}
        className="size-full object-contain"
      />
    </div>
  );
}

export function QrPanel({
  total,
  qr,
  qrImage,
  acknowledged,
  onAcknowledge,
  onImageStatus,
  onReload,
}: {
  total: number;
  qr: QrState;
  qrImage: QrImageStatus;
  acknowledged: boolean;
  onAcknowledge: (v: boolean) => void;
  onImageStatus: (s: QrImageStatus) => void;
  onReload: () => void;
}) {
  if (qr.status === "loading")
    return (
      <div aria-busy="true">
        <Skeleton className="mx-auto aspect-square w-full max-w-[min(16rem,34dvh)]" />
      </div>
    );
  if (qr.status === "missing") return <Problem message={QR_MISSING_MESSAGE} />;
  if (qr.status === "invalid") return <Problem message={QR_INVALID_MESSAGE} />;
  if (qr.status === "error")
    return <Problem message={QR_ERROR_MESSAGE} onRetry={onReload} />;
  return (
    <div className="space-y-3">
      <p className="text-center">
        <span className="block text-sm font-semibold text-muted-foreground">
          Customer pays
        </span>
        <span className="tabular text-3xl font-bold text-primary">
          {formatBaht(total)}
        </span>
      </p>
      <QrImage url={qr.url} onStatus={onImageStatus} onReload={onReload} />
      <p
        role="note"
        className="rounded-md bg-warning-container p-3 text-sm font-semibold text-warning-container-foreground"
      >
        {QR_WARNING}
      </p>
      <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm font-medium">
        <input
          type="checkbox"
          checked={acknowledged}
          disabled={qrImage !== "ok"}
          onChange={(e) => onAcknowledge(e.target.checked)}
          className="mt-0.5 size-6 shrink-0 cursor-pointer appearance-none rounded-full border-2 border-input bg-card bg-center bg-no-repeat transition-colors checked:border-primary checked:bg-primary checked:bg-[url('data:image/svg+xml;utf8,<svg%20xmlns=%22http://www.w3.org/2000/svg%22%20viewBox=%220%200%2016%2016%22%20fill=%22none%22%20stroke=%22white%22%20stroke-width=%222.5%22%20stroke-linecap=%22round%22%20stroke-linejoin=%22round%22><path%20d=%22M3.5%208.5l3%203%206-7%22/></svg>')] checked:bg-[length:70%] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-40"
        />
        <span>
          I checked my banking app and{" "}
          <span className="tabular">{formatBaht(total)}</span> has arrived.
        </span>
      </label>
    </div>
  );
}
