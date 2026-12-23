import { Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { useCategories } from "@/features/categories";
import { useOnline } from "@/shared/hooks/useOnline";
import { catalogErrorMessage } from "@/shared/lib/catalogError";
import { Button } from "@/shared/ui/Button";
import { Field } from "@/shared/ui/Field";
import { Input } from "@/shared/ui/Input";
import { ErrorNotice, OfflineNotice } from "@/shared/ui/Notice";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { useCreateProduct } from "./api/useCatalog";
import { categoryOptions } from "./domain/catalog";
import {
  duplicateSkuIndexes,
  newVariantSchema,
  parseForm,
  productFieldsSchema,
  type FieldErrors,
  type NewVariant,
} from "./domain/forms";
import { ProductFields } from "./ProductFields";

type Row = { name: string; sku: string; price: string; stock: string };
const emptyRow = (): Row => ({ name: "", sku: "", price: "", stock: "0" });
type Kind = "simple" | "multi";

export function CreateProduct() {
  const navigate = useNavigate();
  const online = useOnline();
  const categories = useCategories();
  const create = useCreateProduct();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [kind, setKind] = useState<Kind>("simple");
  const [rows, setRows] = useState<Row[]>([emptyRow()]);
  const [productErrors, setProductErrors] = useState<FieldErrors>({});
  const [rowErrors, setRowErrors] = useState<FieldErrors[]>([]);
  const [submitError, setSubmitError] = useState<string>();

  const visibleRows = kind === "simple" ? rows.slice(0, 1) : rows;
  const patchRow = (i: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  function submit(e: FormEvent) {
    e.preventDefault();
    setSubmitError(undefined);
    const product = parseForm(productFieldsSchema, {
      name,
      description,
      categoryId,
    });
    const dupes = duplicateSkuIndexes(visibleRows.map((r) => r.sku));
    const parsedRows = visibleRows.map((r, i) => {
      const p = parseForm(newVariantSchema, {
        ...r,
        name: kind === "simple" ? "Default" : r.name,
      });
      return !p.ok
        ? p
        : dupes.has(i)
          ? ({
              ok: false,
              errors: { sku: "This SKU is used twice in this product" },
            } as const)
          : p;
    });
    setProductErrors(product.ok ? {} : product.errors);
    setRowErrors(parsedRows.map((p) => (p.ok ? {} : p.errors)));
    if (!product.ok) return;
    const variants: NewVariant[] = [];
    for (const p of parsedRows) {
      if (!p.ok) return;
      variants.push(p.value);
    }
    create.mutate(
      { product: product.value, variants },
      {
        onSuccess: () =>
          void navigate("/stock", {
            state: { notice: `Created ${product.value.name}` },
          }),
        onError: (err) => setSubmitError(catalogErrorMessage(err)),
      },
    );
  }

  return (
    <form onSubmit={submit} className="space-y-6" noValidate>
      <h1 className="text-2xl font-bold">Add product</h1>
      <OfflineNotice />
      <ProductFields
        name={name}
        description={description}
        categoryId={categoryId}
        errors={productErrors}
        categories={categoryOptions(categories.data ?? [], null)}
        onChange={(p) => {
          if (p.name !== undefined) setName(p.name);
          if (p.description !== undefined) setDescription(p.description);
          if (p.categoryId !== undefined) setCategoryId(p.categoryId);
        }}
      />

      <section className="shadow-ambient space-y-4 rounded-lg border border-border/40 bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">Variants &amp; stock</h2>
            <p className="text-sm text-muted-foreground">
              Each variant has its own SKU, price and count.
            </p>
          </div>
          <SegmentedControl
            label="Product type"
            value={kind}
            onChange={setKind}
            options={[
              { value: "simple", label: "Simple" },
              { value: "multi", label: "Multiple variants" },
            ]}
          />
        </div>
        {visibleRows.map((r, i) => (
          <fieldset
            key={i}
            className="space-y-3 rounded-md border border-border/40 p-3"
          >
            <legend className="px-1 text-sm font-semibold">
              {kind === "simple" ? "Details" : `Variant ${i + 1}`}
            </legend>
            <div className="grid grid-cols-2 gap-3">
              {kind === "multi" && (
                <Field label="Variant name" error={rowErrors[i]?.name} className="col-span-2 sm:col-span-1">
                  <Input
                    value={r.name}
                    onChange={(e) => patchRow(i, { name: e.target.value })}
                    autoComplete="off"
                  />
                </Field>
              )}
              <Field
                label="SKU"
                className="col-span-2 sm:col-span-1"
                error={rowErrors[i]?.sku}
                hint="Saved in capitals"
              >
                <Input
                  value={r.sku}
                  onChange={(e) => patchRow(i, { sku: e.target.value })}
                  className="font-mono uppercase"
                  autoComplete="off"
                />
              </Field>
              <Field label="Price (THB)" error={rowErrors[i]?.price}>
                <Input
                  inputMode="decimal"
                  value={r.price}
                  onChange={(e) => patchRow(i, { price: e.target.value })}
                  autoComplete="off"
                />
              </Field>
              <Field label="Starting stock" error={rowErrors[i]?.stock}>
                <Input
                  inputMode="numeric"
                  value={r.stock}
                  onChange={(e) => patchRow(i, { stock: e.target.value })}
                  autoComplete="off"
                />
              </Field>
            </div>
            {kind === "multi" && rows.length > 1 && (
              <Button
                variant="secondary"
                onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}
              >
                <Trash2 className="size-4" aria-hidden /> Remove variant {i + 1}
              </Button>
            )}
          </fieldset>
        ))}
        {kind === "multi" && (
          <Button
            variant="secondary"
            onClick={() => setRows((rs) => [...rs, emptyRow()])}
          >
            <Plus className="size-4" aria-hidden /> Add variant
          </Button>
        )}
      </section>

      {submitError && <ErrorNotice message={submitError} />}
      <Button
        type="submit"
        className="w-full sm:w-auto"
        disabled={!online || create.isPending}
      >
        {create.isPending ? "Saving…" : "Save product"}
      </Button>
    </form>
  );
}
