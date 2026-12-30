import { ArrowLeft } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { catalogErrorMessage } from "@/shared/lib/catalogError";
import { useOnline } from "@/shared/hooks/useOnline";
import { Button } from "@/shared/ui/Button";
import { EmptyState } from "@/shared/ui/EmptyState";
import { Dropdown } from "@/shared/ui/Dropdown";
import { Field } from "@/shared/ui/Field";
import { Input } from "@/shared/ui/Input";
import { ErrorNotice, OfflineNotice } from "@/shared/ui/Notice";
import { Skeleton } from "@/shared/ui/Skeleton";
import {
  useCategories,
  useCreateCategory,
  useUpdateCategory,
  type Category,
} from "./api/useCategories";
import { parseCategoryName } from "./domain/categoryName";

export function CategoriesPage() {
  const categories = useCategories();
  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <Link
          to="/stock"
          aria-label="Back to stock"
          className="grid size-11 place-items-center rounded-full hover:bg-accent"
        >
          <ArrowLeft className="size-5" aria-hidden />
        </Link>
        <div>
          <h1 className="text-2xl font-bold">Categories</h1>
          <p className="text-sm text-muted-foreground">
            Inactive categories can't be picked for products, but existing
            products keep theirs.
          </p>
        </div>
      </div>
      <OfflineNotice />
      <AddCategory />
      {categories.isPending ? (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : categories.isError ? (
        <ErrorNotice
          message={catalogErrorMessage(categories.error)}
          onRetry={() => void categories.refetch()}
        />
      ) : categories.data.length === 0 ? (
        <EmptyState
          title="No categories yet"
          body="Add one above, or create products without a category."
        />
      ) : (
        <ul className="space-y-3">
          {categories.data.map((c) => (
            <CategoryRow key={c.id} category={c} />
          ))}
        </ul>
      )}
    </div>
  );
}

function AddCategory() {
  const online = useOnline();
  const create = useCreateCategory();
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();

  function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = parseCategoryName(name);
    if (!parsed.ok) return setError(parsed.error);
    setError(undefined);
    create.mutate(parsed.value, {
      onSuccess: () => setName(""),
      onError: (err) => setError(catalogErrorMessage(err)),
    });
  }

  return (
    <form
      onSubmit={submit}
      className="shadow-ambient flex flex-wrap items-end gap-3 rounded-lg border border-border/40 bg-card p-4"
    >
      <Field label="New category" error={error} className="min-w-48 flex-1">
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={60}
          autoComplete="off"
        />
      </Field>
      <Button
        type="submit"
        className="w-full sm:w-auto"
        disabled={!online || create.isPending}
      >
        {create.isPending ? "Adding…" : "Add category"}
      </Button>
    </form>
  );
}

function CategoryRow({ category }: { category: Category }) {
  const online = useOnline();
  const update = useUpdateCategory();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(category.name);
  const [error, setError] = useState<string>();

  function rename(e: FormEvent) {
    e.preventDefault();
    const parsed = parseCategoryName(name);
    if (!parsed.ok) return setError(parsed.error);
    setError(undefined);
    update.mutate(
      { id: category.id, name: parsed.value },
      {
        onSuccess: () => setEditing(false),
        onError: (err) => setError(catalogErrorMessage(err)),
      },
    );
  }

  return (
    <li className="shadow-ambient space-y-3 rounded-lg border border-border/40 bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-semibold">{category.name}</span>
          {!category.is_active && (
            <span className="rounded-full bg-muted px-3 py-0.5 text-xs font-semibold text-muted-foreground">
              Inactive
            </span>
          )}
        </div>
        <Dropdown
          label="Actions"
          ariaLabel={`Actions for ${category.name}`}
          align="end"
          items={[
            {
              label: editing ? "Cancel rename" : "Rename",
              onSelect: () => (
                setName(category.name),
                setError(undefined),
                setEditing((v) => !v)
              ),
            },
            {
              label: category.is_active ? "Deactivate" : "Activate",
              disabled: !online || update.isPending,
              onSelect: () =>
                update.mutate(
                  { id: category.id, is_active: !category.is_active },
                  { onError: (err) => setError(catalogErrorMessage(err)) },
                ),
            },
          ]}
        />
      </div>
      {editing && (
        <form onSubmit={rename} className="flex flex-wrap items-end gap-3">
          <Field label="Name" error={error} className="min-w-48 flex-1">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              autoComplete="off"
            />
          </Field>
          <Button type="submit" disabled={!online || update.isPending}>
            {update.isPending ? "Saving…" : "Save"}
          </Button>
        </form>
      )}
      {!editing && error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
    </li>
  );
}
