import { Plus, Search, Tags } from "lucide-react";
import { useState } from "react";
import { useLocation } from "react-router";
import { useCategories } from "@/features/categories";
import { InventoryDialogs } from "@/features/inventory";
import { catalogErrorMessage } from "@/shared/lib/catalogError";
import { EmptyState } from "@/shared/ui/EmptyState";
import { Input } from "@/shared/ui/Input";
import { LinkButton } from "@/shared/ui/LinkButton";
import { ErrorNotice } from "@/shared/ui/Notice";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { Select } from "@/shared/ui/Select";
import { Skeleton } from "@/shared/ui/Skeleton";
import { useCatalog } from "./api/useCatalog";
import {
  filterProducts,
  statusCounts,
  type StatusFilter,
} from "./domain/catalog";
import { ProductCard } from "./ProductCard";

export function StockPage() {
  const catalog = useCatalog();
  const categories = useCategories();
  const notice = (useLocation().state as { notice?: string } | null)?.notice;
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");

  const products = catalog.data ?? [];
  const counts = statusCounts(products, { query, categoryId });
  const shown = filterProducts(products, { query, categoryId, status });
  const options: { value: StatusFilter; label: string }[] = [
    { value: "all", label: `All (${counts.all})` },
    { value: "low", label: `Low stock (${counts.low})` },
    { value: "out", label: `Out of stock (${counts.out})` },
    { value: "inactive", label: `Inactive (${counts.inactive})` },
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Product &amp; Inventory</h1>
        <div className="flex flex-wrap gap-2">
          <LinkButton to="/stock/categories" variant="secondary">
            <Tags className="size-4" aria-hidden /> Categories
          </LinkButton>
          <LinkButton to="/stock/new">
            <Plus className="size-4" aria-hidden /> Add product
          </LinkButton>
        </div>
      </div>

      {notice && (
        <p
          role="status"
          className="rounded-md bg-success-container p-3 text-sm font-medium text-success-container-foreground"
        >
          {notice}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-[1fr_14rem]">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            aria-label="Search products or SKU"
            placeholder="Search name or SKU"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-12"
          />
        </div>
        <Select
          aria-label="Category"
          variant="pill"
          value={categoryId}
          onChange={setCategoryId}
          options={[
            { value: "", label: "All categories" },
            ...(categories.data ?? []).map((c) => ({ value: c.id, label: c.name, ...(c.is_active ? {} : { tag: "Inactive" }) })),
          ]}
        />
      </div>
      <SegmentedControl
        label="Stock filter"
        options={options}
        value={status}
        onChange={setStatus}
      />

      {catalog.isPending ? (
        <div className="space-y-4" aria-busy="true">
          <Skeleton className="h-40" />
          <Skeleton className="h-40" />
        </div>
      ) : catalog.isError ? (
        <ErrorNotice
          message={catalogErrorMessage(catalog.error)}
          onRetry={() => void catalog.refetch()}
        />
      ) : products.length === 0 ? (
        <EmptyState
          title="No products yet"
          body="Add your first product to start selling."
          action={<LinkButton to="/stock/new">Add product</LinkButton>}
        />
      ) : shown.length === 0 ? (
        <EmptyState
          title="No products match"
          body="Try a different search or filter."
        />
      ) : (
        <ul className="space-y-4">
          {shown.map((p) => (
            <ProductCard key={p.id} product={p} />
          ))}
        </ul>
      )}
      <InventoryDialogs />
    </div>
  );
}
