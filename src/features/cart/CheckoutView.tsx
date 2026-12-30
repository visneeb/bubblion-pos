import { useState } from "react";
import { formatBaht, satangToBahtInput } from "@/shared/lib/money";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/Button";
import { Input } from "@/shared/ui/Input";
import { ErrorNotice } from "@/shared/ui/Notice";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { Skeleton } from "@/shared/ui/Skeleton";
import { QrPanel, type QrImageStatus, type QrState } from "./QrPanel";
import {
  chargeReady,
  checkCash,
  errorMessage,
  needsRefresh,
  suggestCash,
  STORAGE_MESSAGE,
  UNCONFIRMED_MESSAGE,
  type Attempt,
  type PaymentMethod,
  type Preview,
  type PreviewLine,
  type Receipt,
} from "./domain/checkout";
import type { Phase } from "./domain/checkoutMachine";

export type PreviewState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; preview: Preview };

const PROBLEM: Record<
  NonNullable<PreviewLine["problem"]>,
  (l: PreviewLine) => string
> = {
  NOT_FOUND: () => "No longer in the catalog",
  PRODUCT_INACTIVE: () => "Not for sale",
  OUT_OF_STOCK: (l) => `Only ${l.stock ?? 0} left`,
};

const panel = "rounded-lg border border-border/40 p-4";

function Lines({ preview }: { preview: Preview }) {
  return (
    <ul className="divide-y divide-border/40">
      {preview.lines.map((l) => (
        <li
          key={l.variant_id}
          className="flex items-start justify-between gap-3 py-2"
        >
          <div className="min-w-0">
            <p className="font-semibold">{l.product_name ?? "Unknown item"}</p>
            <p className="truncate font-mono text-xs text-muted-foreground">
              {l.variant_name ? `${l.variant_name} • ${l.sku}` : l.variant_id}
            </p>
            {l.problem && (
              <p role="alert" className="text-sm font-medium text-destructive">
                {PROBLEM[l.problem](l)}
              </p>
            )}
          </div>
          <div className="text-right">
            <p className="tabular font-bold">
              {l.line_total_satang === null
                ? "—"
                : formatBaht(l.line_total_satang)}
            </p>
            <p className="tabular text-xs text-muted-foreground">
              {l.quantity}
              {l.unit_price_satang === null
                ? ""
                : ` × ${formatBaht(l.unit_price_satang)}`}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

function Total({ label, amount }: { label: string; amount: number }) {
  return (
    <div className="flex items-center justify-between border-t border-border/40 pt-3">
      <span className="font-semibold">{label}</span>
      <span className="tabular text-3xl font-bold text-primary">
        {formatBaht(amount)}
      </span>
    </div>
  );
}

const DISCARD_MESSAGES = {
  exists:
    "This sale exists on the server. Use Check again to load it; it cannot be discarded.",
  uncertain:
    "The server could not confirm whether this sale exists (for example your access to this store ended), so it was kept. Ask an owner to look up the reference, or restore your access and Check again.",
  unregistered:
    "The server has no record of this sale being started, so it could not be discarded and was kept on this device. Check again would send it as a new sale, so only do that if the customer is paying. Otherwise ask an owner for help.",
  busy:
    "The original request is still being processed. Wait a few seconds and try Discard again, or use Check again.",
} as const;

function Unconfirmed({
  attempt,
  online,
  onRetry,
  onDiscard,
}: {
  attempt: Attempt;
  online: boolean;
  onRetry: () => void;
  onDiscard: () => Promise<"discarded" | keyof typeof DISCARD_MESSAGES>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const items = attempt.items.reduce((n, i) => n + i.quantity, 0);
  return (
    <div className="space-y-4">
      <div
        role="alert"
        className="space-y-2 rounded-md bg-warning-container p-4 text-sm font-medium text-warning-container-foreground"
      >
        <p className="text-base font-bold">Sale not confirmed</p>
        <p>{UNCONFIRMED_MESSAGE}</p>
      </div>
      <dl
        className={cn(
          panel,
          "grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm",
        )}
      >
        <dt className="text-muted-foreground">Payment</dt>
        <dd className="text-right font-semibold">
          {attempt.method === "cash" ? "Cash" : "PromptPay QR"}
        </dd>
        <dt className="text-muted-foreground">Items</dt>
        <dd className="tabular text-right font-semibold">{items}</dd>
        <dt className="text-muted-foreground">Total</dt>
        <dd className="tabular text-right font-semibold">
          {formatBaht(attempt.expectedTotal)}
        </dd>
        {attempt.method === "cash" && (
          <>
            <dt className="text-muted-foreground">Cash received</dt>
            <dd className="tabular text-right font-semibold">
              {formatBaht(attempt.cashReceived)}
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">Reference</dt>
        <dd className="text-right font-mono text-xs">{attempt.key}</dd>
      </dl>
      {!online && (
        <p role="status" className="text-sm font-medium text-muted-foreground">
          Offline. Reconnect to check this sale. The cart stays locked until it
          is confirmed.
        </p>
      )}
      <Button onClick={onRetry} disabled={!online} className="w-full">
        Check again
      </Button>
      {note && (
        <p role="status" className="text-sm font-medium text-warning-container-foreground">
          {note}
        </p>
      )}
      {!confirming ? (
        <Button
          variant="secondary"
          onClick={() => setConfirming(true)}
          disabled={!online}
          className="w-full"
        >
          Discard this sale…
        </Button>
      ) : (
        <div className="space-y-2 rounded-md border border-border/60 p-3 text-sm">
          <p>
            Only discard if the customer did not pay. The server closes this
            sale for good: it can never be charged afterwards. If it already
            went through, or we cannot tell, it is kept. The cart is kept.
          </p>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void onDiscard()
                  .then((r) => setNote(r === "discarded" ? null : DISCARD_MESSAGES[r]))
                  .finally(() => {
                    setBusy(false);
                    setConfirming(false);
                  });
              }}
              className="flex-1"
            >
              Yes, discard
            </Button>
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => setConfirming(false)}
              className="flex-1"
            >
              Keep it
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function Done({
  receipt,
  onNewSale,
}: {
  receipt: Receipt;
  onNewSale: () => void;
}) {
  const change = receipt.change_given_satang;
  return (
    <div className="space-y-4" aria-live="polite">
      <div className="rounded-lg bg-success-container p-4 text-success-container-foreground">
        <p className="text-sm font-semibold">Sale recorded</p>
        <p className="tabular text-2xl font-bold">Order #{receipt.order_no}</p>
      </div>
      {receipt.replayed && (
        <p
          role="status"
          className="rounded-md bg-secondary-container p-3 text-sm font-medium text-secondary-container-foreground"
        >
          This sale had already been recorded. These are the original order’s
          figures. Nothing was charged twice.
        </p>
      )}
      <dl className={cn(panel, "grid grid-cols-[auto_1fr] gap-x-4 gap-y-1")}>
        <dt className="text-muted-foreground">Total</dt>
        <dd className="tabular text-right text-lg font-bold">
          {formatBaht(receipt.total_satang)}
        </dd>
        <dt className="text-muted-foreground">Payment</dt>
        <dd className="text-right font-semibold">
          {change === null ? "PromptPay QR (confirmed by seller)" : "Cash"}
        </dd>
        {change !== null && (
          <>
            <dt className="text-muted-foreground">Cash received</dt>
            <dd className="tabular text-right font-semibold">
              {formatBaht(receipt.total_satang + change)}
            </dd>
            <dt className="text-muted-foreground">Change due</dt>
            <dd className="tabular text-right text-2xl font-bold text-primary">
              {formatBaht(change)}
            </dd>
          </>
        )}
      </dl>
      <Button onClick={onNewSale} className="w-full">
        New sale
      </Button>
    </div>
  );
}

function ChangeBox({ total, cash }: { total: number; cash: string }) {
  const c = checkCash(total, cash);
  const base = "rounded-md p-3 text-center";
  return (
    <div aria-live="polite" className="space-y-1">
      {c.status === "ok" ? (
        <div
          className={cn(
            base,
            "bg-success-container text-success-container-foreground",
          )}
        >
          <p className="text-sm font-semibold">Change due</p>
          <p className="tabular text-3xl font-bold">{formatBaht(c.change)}</p>
        </div>
      ) : c.status === "insufficient" ? (
        <p
          className={cn(
            base,
            "bg-destructive-container/30 font-semibold text-destructive",
          )}
        >
          Short by <span className="tabular">{formatBaht(c.shortfall)}</span>
        </p>
      ) : (
        <p className={cn(base, "bg-muted text-sm text-muted-foreground")}>
          {c.status === "invalid"
            ? "Enter an amount like 100 or 100.50."
            : "Enter the cash received."}
        </p>
      )}
    </div>
  );
}

export function CheckoutView({
  phase,
  preview,
  online,
  cash,
  onCash,
  onConfirm,
  onRetry,
  onDiscard,
  onReload,
  onBackToCart,
  onNewSale,
  method,
  onMethod,
  qr,
  qrImage,
  acknowledged,
  onAcknowledge,
  onImageStatus,
  onReloadQr,
  storageError = false,
}: {
  phase: Phase;
  preview: PreviewState;
  online: boolean;
  cash: string;
  onCash: (v: string) => void;
  onConfirm: () => void;
  onRetry: () => void;
  onDiscard: () => Promise<"discarded" | keyof typeof DISCARD_MESSAGES>;
  onReload: () => void;
  onBackToCart: () => void;
  onNewSale: () => void;
  method: PaymentMethod;
  onMethod: (m: PaymentMethod) => void;
  qr: QrState;
  qrImage: QrImageStatus;
  acknowledged: boolean;
  onAcknowledge: (v: boolean) => void;
  onImageStatus: (s: QrImageStatus) => void;
  onReloadQr: () => void;
  /** The last confirm was not sent because the sale could not be saved on this device. */
  storageError?: boolean;
}) {
  if (phase.name === "completed")
    return <Done receipt={phase.receipt} onNewSale={onNewSale} />;
  if (phase.name === "unconfirmed")
    return (
      <Unconfirmed
        attempt={phase.attempt}
        online={online}
        onRetry={onRetry}
        onDiscard={onDiscard}
      />
    );

  const submitting = phase.name === "submitting";
  if (preview.status === "loading")
    return (
      <div aria-busy="true" className="space-y-3">
        <Skeleton className="h-24" />
        <Skeleton className="h-16" />
      </div>
    );
  if (preview.status === "error")
    return <ErrorNotice message={preview.message} onRetry={onReload} />;

  const p = preview.preview;
  const blocked =
    !p.lines.every((l) => l.problem === null) || p.lines.length === 0;
  const ready = chargeReady(p, cash);
  const quick = suggestCash(p.total_satang);
  const qrConfirmable =
    qr.status === "ready" && qrImage === "ok" && acknowledged;
  return (
    <div className="space-y-4">
      {phase.name === "failed" && (
        <div
          role="alert"
          className="space-y-1 rounded-md bg-destructive-container/30 p-3 text-sm font-medium"
        >
          <p>{errorMessage(phase.code)}</p>
          {needsRefresh(phase.code) && (
            <p className="text-muted-foreground">
              The order below is updated. Nothing was charged.
            </p>
          )}
          {!needsRefresh(phase.code) && phase.code !== "INSUFFICIENT_CASH" && (
            <p className="text-muted-foreground">Nothing was charged.</p>
          )}
        </div>
      )}
      {storageError && (
        <p
          role="alert"
          className="rounded-md bg-destructive-container/30 p-3 text-sm font-medium"
        >
          {STORAGE_MESSAGE}
        </p>
      )}
      <Lines preview={p} />
      <Total label="Total" amount={p.total_satang} />

      {blocked ? (
        <div className="space-y-3">
          <p
            role="alert"
            className="rounded-md bg-warning-container p-3 text-sm font-medium text-warning-container-foreground"
          >
            Some items can’t be sold as they are. Go back to the cart to fix the
            quantity or remove them.
          </p>
          <Button variant="secondary" onClick={onBackToCart} className="w-full">
            Back to cart
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <SegmentedControl
            label="Payment method"
            value={method}
            onChange={(m) => !submitting && onMethod(m)}
            options={[
              { value: "cash", label: "Cash" },
              { value: "promptpay_qr", label: "PromptPay QR" },
            ]}
          />
          {method === "promptpay_qr" ? (
            <div className="space-y-3">
              <QrPanel
                total={p.total_satang}
                qr={qr}
                qrImage={qrImage}
                acknowledged={acknowledged}
                onAcknowledge={onAcknowledge}
                onImageStatus={onImageStatus}
                onReload={onReloadQr}
              />
              {!online && (
                <p
                  role="status"
                  className="text-sm font-medium text-muted-foreground"
                >
                  Offline. Reconnect to complete the sale.
                </p>
              )}
              {qr.status === "ready" && (
                <Button
                  onClick={onConfirm}
                  disabled={!qrConfirmable || !online || submitting}
                  className="w-full"
                >
                  {submitting ? "Recording sale…" : "Payment received"}
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <label className="block space-y-1.5">
                <span className="text-sm font-semibold">
                  Cash received (THB)
                </span>
                <Input
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0"
                  value={cash}
                  disabled={submitting}
                  onChange={(e) => onCash(e.target.value)}
                  className="tabular text-lg"
                />
              </label>
              <div
                className="flex flex-wrap gap-2"
                role="group"
                aria-label="Quick amounts"
              >
                {quick.map((v) => (
                  <button
                    key={v}
                    type="button"
                    disabled={submitting}
                    onClick={() => onCash(satangToBahtInput(v))}
                    className="tabular min-h-11 rounded-full border border-border/50 bg-card px-4 text-sm font-semibold hover:bg-accent disabled:opacity-40"
                  >
                    {v === p.total_satang ? "Exact" : formatBaht(v)}
                  </button>
                ))}
              </div>
              <ChangeBox total={p.total_satang} cash={cash} />
              {!online && (
                <p
                  role="status"
                  className="text-sm font-medium text-muted-foreground"
                >
                  Offline. Reconnect to complete the sale.
                </p>
              )}
              <Button
                onClick={onConfirm}
                disabled={!ready || !online || submitting}
                className="w-full"
              >
                {submitting ? "Recording sale…" : "Complete cash sale"}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
