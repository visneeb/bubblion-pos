import { History, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { useInventoryActions } from "@/features/inventory";
import { useOnline } from "@/shared/hooks/useOnline";
import { catalogErrorMessage } from "@/shared/lib/catalogError";
import { satangToBahtInput } from "@/shared/lib/money";
import { Button } from "@/shared/ui/Button";
import { Field } from "@/shared/ui/Field";
import { Input } from "@/shared/ui/Input";
import { StockBadge } from "@/shared/ui/StockBadge";
import { useSetVariantActive, useUpdateVariant } from "./api/useCatalog";
import type { CatalogVariant } from "./domain/catalog";
import { ImageField } from "./ImageField";
import {
  parseForm,
  variantFieldsSchema,
  type FieldErrors,
} from "./domain/forms";

// Every row owns its mutations, so loading, success and failure never leak between variants.
export function VariantEditor({
  variant,
  productName,
  productImagePath,
}: {
  variant: CatalogVariant;
  productName: string;
  productImagePath: string | null;
}) {
  const online = useOnline();
  const { openAdjust, openHistory } = useInventoryActions();
  const update = useUpdateVariant();
  const toggle = useSetVariantActive();
  const [name, setName] = useState(variant.name);
  const [sku, setSku] = useState(variant.sku);
  const [price, setPrice] = useState(satangToBahtInput(variant.price_satang));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string>();

  const parsed = parseForm(variantFieldsSchema, { name, sku, price });
  const dirty =
    !parsed.ok ||
    parsed.value.name !== variant.name ||
    parsed.value.sku !== variant.sku ||
    parsed.value.price !== variant.price_satang;
  const edit =
    (set: (v: string) => void) => (e: { target: { value: string } }) => (
      set(e.target.value),
      setSaved(false)
    );

  function save() {
    setErrors(parsed.ok ? {} : parsed.errors);
    if (!parsed.ok) return;
    setError(undefined);
    update.mutate(
      { id: variant.id, ...parsed.value },
      {
        onSuccess: () => (
          setSaved(true),
          setName(parsed.value.name),
          setSku(parsed.value.sku),
          setPrice(satangToBahtInput(parsed.value.price))
        ),
        onError: (err) => (setSaved(false), setError(catalogErrorMessage(err))),
      },
    );
  }

  return (
    <fieldset
      aria-label={`Variant ${variant.name}`}
      className="shadow-ambient space-y-3 rounded-lg border border-border/40 bg-card p-4"
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Field
          label="Variant name"
          error={errors.name}
          className="col-span-2 sm:col-span-1"
        >
          <Input value={name} onChange={edit(setName)} autoComplete="off" />
        </Field>
        <Field label="SKU" error={errors.sku}>
          <Input
            value={sku}
            onChange={edit(setSku)}
            className="font-mono uppercase"
            autoComplete="off"
          />
        </Field>
        <Field label="Price (THB)" error={errors.price}>
          <Input
            inputMode="decimal"
            value={price}
            onChange={edit(setPrice)}
            autoComplete="off"
          />
        </Field>
      </div>
      <ImageField
        label={`Photo for ${variant.name}`}
        owner={{ kind: "variant", id: variant.id }}
        savedPath={variant.image_path}
        inheritedPath={productImagePath}
        size="sm"
      />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm">Stock</span>
        <StockBadge stock={variant.stock} />
        {!variant.is_active && (
          <span className="rounded-full bg-muted px-3 py-0.5 text-xs font-semibold text-muted-foreground">
            Inactive
          </span>
        )}
        <div className="basis-full sm:hidden" />
        <Button
          variant="secondary"
          className="max-sm:flex-1"
          onClick={() => openAdjust(variant.id)}
          aria-label={`Adjust stock for ${productName} ${variant.name}`}
        >
          <SlidersHorizontal className="size-4" aria-hidden /> Adjust
        </Button>
        <Button
          variant="secondary"
          className="max-sm:flex-1"
          onClick={() => openHistory(variant.id)}
          aria-label={`Stock history for ${productName} ${variant.name}`}
        >
          <History className="size-4" aria-hidden /> History
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          className="max-sm:flex-1"
          onClick={save}
          disabled={!online || !dirty || update.isPending}
          aria-label={`Save ${variant.name}`}
        >
          {update.isPending ? "Saving…" : "Save variant"}
        </Button>
        <Button
          variant="secondary"
          className="max-sm:flex-1"
          disabled={!online || toggle.isPending}
          onClick={() => (
            setError(undefined),
            toggle.mutate(
              { id: variant.id, active: !variant.is_active },
              { onError: (err) => setError(catalogErrorMessage(err)) },
            )
          )}
          aria-label={`${variant.is_active ? "Deactivate" : "Activate"} ${variant.name}`}
        >
          {variant.is_active ? "Deactivate" : "Activate"}
        </Button>
        {saved && (
          <span role="status" className="text-sm font-semibold text-success">
            Saved
          </span>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
    </fieldset>
  );
}
