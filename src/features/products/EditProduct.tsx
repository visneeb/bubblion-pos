import { useState, type FormEvent } from "react";
import { useCategories } from "@/features/categories";
import { useOnline } from "@/shared/hooks/useOnline";
import { catalogErrorMessage } from "@/shared/lib/catalogError";
import { Button } from "@/shared/ui/Button";
import { EmptyState } from "@/shared/ui/EmptyState";
import { ErrorNotice, OfflineNotice } from "@/shared/ui/Notice";
import { Skeleton } from "@/shared/ui/Skeleton";
import { Switch } from "@/shared/ui/Switch";
import { InventoryDialogs } from "@/features/inventory";
import {
  useCatalog,
  useSetProductActive,
  useUpdateProduct,
} from "./api/useCatalog";
import { categoryOptions, type CatalogProduct } from "./domain/catalog";
import {
  parseForm,
  productFieldsSchema,
  type FieldErrors,
} from "./domain/forms";
import { AddVariant } from "./AddVariant";
import { ImageField } from "./ImageField";
import { ProductFields } from "./ProductFields";
import { VariantEditor } from "./VariantEditor";

export function EditProduct({ productId }: { productId: string }) {
  const catalog = useCatalog();
  if (catalog.isPending) return <Skeleton className="h-64" />;
  if (catalog.isError)
    return (
      <ErrorNotice
        message={catalogErrorMessage(catalog.error)}
        onRetry={() => void catalog.refetch()}
      />
    );
  const product = catalog.data.find((p) => p.id === productId);
  if (!product)
    return (
      <EmptyState
        title="Product not found"
        body="It may have been removed, or the link is wrong."
      />
    );
  return <Loaded product={product} />;
}

function Loaded({ product }: { product: CatalogProduct }) {
  const online = useOnline();
  const categories = useCategories();
  const update = useUpdateProduct();
  const setActive = useSetProductActive();
  const [name, setName] = useState(product.name);
  const [description, setDescription] = useState(product.description ?? "");
  const [categoryId, setCategoryId] = useState(product.category_id ?? "");
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string>();

  function save(e: FormEvent) {
    e.preventDefault();
    const parsed = parseForm(productFieldsSchema, {
      name,
      description,
      categoryId,
    });
    setErrors(parsed.ok ? {} : parsed.errors);
    if (!parsed.ok) return;
    setError(undefined);
    update.mutate(
      {
        id: product.id,
        name: parsed.value.name,
        description: parsed.value.description,
        categoryId: parsed.value.categoryId,
      },
      {
        onSuccess: () => setSaved(true),
        onError: (err) => (setSaved(false), setError(catalogErrorMessage(err))),
      },
    );
  }
  const touch = () => setSaved(false);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Edit product</h1>
      <OfflineNotice />

      <section className="shadow-ambient flex items-center justify-between gap-4 rounded-lg border border-border/40 bg-card p-4">
        <div>
          <h2 className="text-lg font-bold">Show in POS register</h2>
          <p className="text-sm text-muted-foreground">
            {product.is_active
              ? "Available to all active sellers."
              : "Hidden from the register."}
          </p>
        </div>
        <Switch
          label="Show in POS register"
          checked={product.is_active}
          disabled={!online || setActive.isPending}
          onChange={(next) => (
            setError(undefined),
            setActive.mutate(
              { id: product.id, active: next },
              { onError: (err) => setError(catalogErrorMessage(err)) },
            )
          )}
        />
      </section>

      <section className="shadow-ambient space-y-3 rounded-lg border border-border/40 bg-card p-4">
        <h2 className="text-lg font-bold">Product photo</h2>
        <ImageField
          label="Product photo"
          owner={{ kind: "product", id: product.id }}
          savedPath={product.image_path}
        />
      </section>

      <form onSubmit={save} className="space-y-4" noValidate>
        <ProductFields
          name={name}
          description={description}
          categoryId={categoryId}
          errors={errors}
          categories={categoryOptions(
            categories.data ?? [],
            product.category_id,
          )}
          onChange={(p) => {
            touch();
            if (p.name !== undefined) setName(p.name);
            if (p.description !== undefined) setDescription(p.description);
            if (p.categoryId !== undefined) setCategoryId(p.categoryId);
          }}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            className="w-full sm:w-auto"
            disabled={!online || update.isPending}
          >
            {update.isPending ? "Saving…" : "Save product"}
          </Button>
          {saved && (
            <span role="status" className="text-sm font-semibold text-success">
              Product saved
            </span>
          )}
        </div>
      </form>
      {error && <ErrorNotice message={error} />}

      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-bold">Variants &amp; stock</h2>
          <p className="text-sm text-muted-foreground">
            Each variant saves on its own. Stock changes go through Adjust, so
            every change has a reason.
          </p>
        </div>
        {product.variants.map((v) => (
          <VariantEditor
            key={v.id}
            variant={v}
            productName={product.name}
            productImagePath={product.image_path}
          />
        ))}
        <AddVariant productId={product.id} />
      </section>
      <InventoryDialogs />
    </div>
  );
}
