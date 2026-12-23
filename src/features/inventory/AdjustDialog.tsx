import { useState, type FormEvent } from "react";
import { useOnline } from "@/shared/hooks/useOnline";
import { catalogErrorMessage } from "@/shared/lib/catalogError";
import { Button } from "@/shared/ui/Button";
import { Field } from "@/shared/ui/Field";
import { Input } from "@/shared/ui/Input";
import { ErrorNotice, OfflineNotice } from "@/shared/ui/Notice";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { Select } from "@/shared/ui/Select";
import { StockBadge } from "@/shared/ui/StockBadge";
import {
  useAdjustStock,
  useVariantHeader,
  type VariantHeader,
} from "./api/useStock";
import {
  ADJUST_MODES,
  parseAdjust,
  REASON_PRESETS,
  type AdjustErrors,
  type AdjustMode,
  type ReasonPreset,
} from "./domain/adjust";

export function AdjustForm({
  variantId,
  onDone,
}: {
  variantId: string;
  onDone: () => void;
}) {
  const header = useVariantHeader(variantId);
  if (header.isPending)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading…
      </p>
    );
  if (header.isError)
    return (
      <ErrorNotice
        message={catalogErrorMessage(header.error)}
        onRetry={() => void header.refetch()}
      />
    );
  if (!header.data)
    return <ErrorNotice message="This variant no longer exists." />;
  return <Form variant={header.data} onDone={onDone} />;
}

function Form({
  variant,
  onDone,
}: {
  variant: VariantHeader;
  onDone: () => void;
}) {
  const online = useOnline();
  const adjust = useAdjustStock();
  const [mode, setMode] = useState<AdjustMode>("add");
  const [quantity, setQuantity] = useState("");
  const [preset, setPreset] = useState<ReasonPreset | "">("");
  const [note, setNote] = useState("");
  const [errors, setErrors] = useState<AdjustErrors>({});
  const [submitError, setSubmitError] = useState<string>();

  const parsed = parseAdjust({
    mode,
    current: variant.stock,
    quantity,
    preset,
    note,
  });
  const preview = parsed.ok ? parsed.after : null;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!parsed.ok) return setErrors(parsed.errors);
    setErrors({});
    setSubmitError(undefined);
    adjust.mutate(
      {
        variantId: variant.id,
        mode,
        quantity: parsed.quantity,
        reason: parsed.reason,
      },
      {
        onSuccess: onDone,
        onError: (err) => setSubmitError(catalogErrorMessage(err)),
      },
    );
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="rounded-md bg-muted p-3">
        <p className="font-semibold">{variant.product_name}</p>
        <p className="text-sm text-muted-foreground">
          {variant.name} • <span className="font-mono">{variant.sku}</span>
        </p>
        <p className="mt-2 flex items-center gap-2 text-sm">
          Current stock <strong className="tabular">{variant.stock}</strong>{" "}
          <StockBadge stock={variant.stock} />
        </p>
      </div>
      <OfflineNotice />
      <SegmentedControl
        label="Adjustment type"
        options={ADJUST_MODES}
        value={mode}
        onChange={setMode}
      />
      <Field
        label={mode === "set" ? "New stock count" : "Quantity"}
        error={errors.quantity}
      >
        <Input
          inputMode="numeric"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          autoComplete="off"
        />
      </Field>
      <p aria-live="polite" className="text-sm">
        Stock after: <strong className="tabular">{preview ?? "—"}</strong>
      </p>
      <Field label="Reason" error={errors.reason}>
        <Select
          value={preset}
          onChange={(v) => setPreset(v as ReasonPreset | "")}
          placeholder="Choose a reason…"
          options={REASON_PRESETS.map((r) => ({ value: r, label: r }))}
        />
      </Field>
      <Field
        label={preset === "Other" ? "Describe the reason" : "Note (optional)"}
      >
        <Input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={200}
          autoComplete="off"
        />
      </Field>
      {submitError && <ErrorNotice message={submitError} />}
      <Button
        type="submit"
        className="w-full"
        disabled={!online || adjust.isPending}
      >
        {adjust.isPending ? "Applying…" : "Apply adjustment"}
      </Button>
    </form>
  );
}
