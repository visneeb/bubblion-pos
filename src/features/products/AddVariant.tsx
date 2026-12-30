import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useOnline } from "@/shared/hooks/useOnline";
import { catalogErrorMessage } from "@/shared/lib/catalogError";
import { Button } from "@/shared/ui/Button";
import { Field } from "@/shared/ui/Field";
import { Input } from "@/shared/ui/Input";
import { ErrorNotice } from "@/shared/ui/Notice";
import { useAddVariant } from "./api/useCatalog";
import { newVariantSchema, parseForm, type FieldErrors } from "./domain/forms";

export function AddVariant({ productId }: { productId: string }) {
  const online = useOnline();
  const add = useAddVariant();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    name: "",
    sku: "",
    price: "",
    stock: "0",
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string>();
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  if (!open) {
    return (
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden /> Add variant
      </Button>
    );
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = parseForm(newVariantSchema, form);
    setErrors(parsed.ok ? {} : parsed.errors);
    if (!parsed.ok) return;
    setError(undefined);
    add.mutate(
      { productId, variant: parsed.value },
      {
        onSuccess: () => (
          setForm({ name: "", sku: "", price: "", stock: "0" }),
          setOpen(false)
        ),
        // Partial success (STOCK_NOT_SET) still created the variant, so close the form and show the message.
        onError: (err) => setError(catalogErrorMessage(err)),
      },
    );
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className="shadow-ambient space-y-3 rounded-lg border border-border/40 bg-card p-4"
    >
      <h3 className="font-bold">New variant</h3>
      <div className="grid grid-cols-2 gap-3">
        <Field label="New variant name" error={errors.name} className="col-span-2 sm:col-span-1">
          <Input value={form.name} onChange={set("name")} autoComplete="off" />
        </Field>
        <Field
          label="New variant SKU"
          className="col-span-2 sm:col-span-1"
          error={errors.sku}
          hint="Saved in capitals"
        >
          <Input
            value={form.sku}
            onChange={set("sku")}
            className="font-mono uppercase"
            autoComplete="off"
          />
        </Field>
        <Field label="New variant price (THB)" error={errors.price}>
          <Input
            inputMode="decimal"
            value={form.price}
            onChange={set("price")}
            autoComplete="off"
          />
        </Field>
        <Field label="Starting stock" error={errors.stock}>
          <Input
            inputMode="numeric"
            value={form.stock}
            onChange={set("stock")}
            autoComplete="off"
          />
        </Field>
      </div>
      {error && <ErrorNotice message={error} />}
      <div className="flex gap-2">
        <Button type="submit" disabled={!online || add.isPending}>
          {add.isPending ? "Adding…" : "Add variant"}
        </Button>
        <Button
          variant="secondary"
          onClick={() => (setOpen(false), setError(undefined))}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
