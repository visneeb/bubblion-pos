import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { useOnline } from "@/shared/hooks/useOnline";
import { storeScope, useActiveStore } from "@/shared/lib/activeStore";
import { catalogKey } from "@/shared/lib/catalogKeys";
import { Dialog } from "@/shared/ui/Dialog";
import { previewCheckout, previewErrorMessage } from "./api/checkout";
import { fetchPromptPayQr, QR_URL_TTL_S } from "./api/promptpay";
import { CheckoutView, type PreviewState } from "./CheckoutView";
import { useCheckout, useCheckoutStore } from "./checkoutStore";
import type { CartLine } from "./domain/cart";
import {
  canCharge,
  chargeReady,
  makeAttempt,
  needsRefresh,
  toCheckoutItems,
  type PaymentMethod,
} from "./domain/checkout";
import type { QrImageStatus, QrState } from "./QrPanel";
import { useCart } from "./store";

// Owns the checkout dialog: preview + QR queries, payment inputs, and wiring to the checkout store. All
// money and state rules live in domain/ and the store; this only connects them.
export function CheckoutDialog({
  userId,
  open,
  onOpen,
  onClose,
}: {
  userId: string;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  const { storeId } = useActiveStore();
  const scope = storeScope(userId, storeId);
  const {
    phase,
    storageError,
    submit,
    retry,
    discard,
    reset,
    newSale,
    startQr,
    back,
  } = useCheckout(scope);
  const { lines } = useCart(scope);
  const online = useOnline();
  const qc = useQueryClient();
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [cash, setCash] = useState("");
  // The seller's "I checked my banking app" is for ONE amount: if the total moves, it no longer holds.
  const [ackTotal, setAckTotal] = useState<number | null>(null);
  const [qrImage, setQrImage] = useState<QrImageStatus>("loading");

  // A restored or newly unconfirmed sale must be seen: reopen (it stays dismissible).
  useEffect(() => {
    if (phase.name === "unconfirmed") onOpen();
  }, [phase.name, onOpen]);

  const live =
    open &&
    (phase.name === "reviewing" ||
      phase.name === "awaiting_qr" ||
      phase.name === "failed" ||
      phase.name === "submitting");
  const q = usePreview(storeId, scope, lines, live);
  // Never offer figures that are being replaced: while (re)fetching, the preview is "loading".
  const preview: PreviewState = q.isFetching
    ? { status: "loading" }
    : q.isError
      ? { status: "error", message: previewErrorMessage(q.error) }
      : q.data
        ? { status: "ready", preview: q.data }
        : { status: "loading" };
  const total =
    preview.status === "ready" ? preview.preview.total_satang : null;

  const qrQuery = usePromptPayQr(
    storeId,
    scope,
    live && method === "promptpay_qr",
  );
  const qr: QrState = qrQuery.data
    ? qrQuery.data.kind === "ready"
      ? { status: "ready", url: qrQuery.data.url }
      : { status: qrQuery.data.kind }
    : qrQuery.isError
      ? { status: "error" }
      : { status: "loading" };
  const refetchQr = qrQuery.refetch;
  const reloadQr = useCallback(() => void refetchQr(), [refetchQr]);

  // Stock/price/availability refusals: reload catalog and preview so the seller reviews fresh figures.
  const failedCode = phase.name === "failed" ? phase.code : null;
  const refetch = q.refetch;
  useEffect(() => {
    if (failedCode && needsRefresh(failedCode)) {
      void qc.invalidateQueries({ queryKey: catalogKey(storeId) });
      void refetch();
    }
  }, [failedCode, qc, refetch, storeId]);

  function resetInputs() {
    setMethod("cash");
    setCash("");
    setAckTotal(null);
    setQrImage("loading");
  }

  function close() {
    if (phase.name === "failed" || phase.name === "awaiting_qr") reset();
    if (phase.name === "completed") newSale();
    if (phase.name !== "completed" && phase.name !== "unconfirmed")
      resetInputs();
    onClose();
  }

  function chooseMethod(m: PaymentMethod) {
    if (phase.name === "submitting" || m === method) return;
    if (phase.name === "failed") reset();
    setMethod(m);
    setAckTotal(null);
    setQrImage("loading");
    if (m === "promptpay_qr") startQr();
    else back();
  }

  function confirm() {
    const data = !q.isFetching ? q.data : undefined;
    if (!data || !canCharge(data)) return;
    const items = toCheckoutItems(lines);
    if (method === "cash") {
      const ready = chargeReady(data, cash);
      if (!ready) return;
      submit(
        makeAttempt({
          storeId,
          items,
          method: "cash",
          cashReceived: ready.received,
          expectedTotal: data.total_satang,
        }),
        online,
      );
      return;
    }
    // PromptPay: only after the seller ticked the banking-app check for THIS total, with the QR visible.
    if (
      qr.status !== "ready" ||
      qrImage !== "ok" ||
      ackTotal !== data.total_satang
    )
      return;
    submit(
      makeAttempt({
        storeId,
        items,
        method: "promptpay_qr",
        cashReceived: 0,
        expectedTotal: data.total_satang,
      }),
      online,
    );
    // consumed once actually sent: after any outcome the seller must check the banking app again
    if (useCheckoutStore.getState().phase.name === "submitting")
      setAckTotal(null);
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title={phase.name === "completed" ? "Sale complete" : "Checkout"}
      dismissible={phase.name !== "submitting"}
    >
      <CheckoutView
        phase={phase}
        preview={preview}
        online={online}
        cash={cash}
        onCash={setCash}
        onConfirm={confirm}
        onRetry={() => retry(online)}
        onDiscard={discard}
        onReload={() => void q.refetch()}
        onBackToCart={close}
        onNewSale={() => {
          resetInputs();
          newSale();
          onClose();
        }}
        method={method}
        onMethod={chooseMethod}
        qr={qr}
        qrImage={qrImage}
        acknowledged={total !== null && ackTotal === total}
        onAcknowledge={(v) => setAckTotal(v ? total : null)}
        onImageStatus={setQrImage}
        onReloadQr={reloadQr}
        storageError={storageError}
      />
    </Dialog>
  );
}

function usePreview(
  storeId: string,
  scope: string,
  lines: CartLine[],
  enabled: boolean,
) {
  const items = toCheckoutItems(lines);
  return useQuery({
    queryKey: ["checkout-preview", scope, items],
    queryFn: () => previewCheckout(storeId, items),
    enabled: enabled && items.length > 0,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });
}

// The QR is signed for QR_URL_TTL_S; re-sign a minute early while the QR step is on screen, and again
// on focus. Nothing is cached across users or Stores (the key holds the user + Store scope) or persisted.
function usePromptPayQr(storeId: string, scope: string, enabled: boolean) {
  const refreshMs = (QR_URL_TTL_S - 60) * 1000;
  return useQuery({
    queryKey: ["promptpay-qr", scope],
    queryFn: () => fetchPromptPayQr(storeId),
    enabled,
    staleTime: refreshMs,
    refetchInterval: refreshMs,
    gcTime: 0,
    retry: false,
  });
}
