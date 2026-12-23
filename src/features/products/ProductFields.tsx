import { Field } from "@/shared/ui/Field";
import { Input } from "@/shared/ui/Input";
import { Select } from "@/shared/ui/Select";
import type { CategoryOption } from "./domain/catalog";
import type { FieldErrors } from "./domain/forms";

// Name, description and category: shared by create and edit.
export function ProductFields({
  name,
  description,
  categoryId,
  errors,
  categories,
  onChange,
}: {
  name: string;
  description: string;
  categoryId: string;
  errors: FieldErrors;
  categories: CategoryOption[];
  onChange: (patch: {
    name?: string;
    description?: string;
    categoryId?: string;
  }) => void;
}) {
  return (
    <section className="shadow-ambient space-y-4 rounded-lg border border-border/40 bg-card p-4">
      <h2 className="text-lg font-bold">Product details</h2>
      <Field label="Product name" error={errors.name}>
        <Input
          value={name}
          onChange={(e) => onChange({ name: e.target.value })}
          maxLength={120}
          autoComplete="off"
        />
      </Field>
      <Field label="Category" error={errors.categoryId}>
        <Select
          value={categoryId}
          onChange={(v) => onChange({ categoryId: v })}
          options={[{ value: "", label: "No category" }, ...categories.map((c) => ({ value: c.id, label: c.label }))]}
        />
      </Field>
      <Field label="Description (optional)" error={errors.description}>
        <textarea
          value={description}
          onChange={(e) => onChange({ description: e.target.value })}
          rows={3}
          maxLength={500}
          className="w-full rounded-md border border-input bg-muted p-4 text-base focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-ring/40"
        />
      </Field>
    </section>
  );
}
