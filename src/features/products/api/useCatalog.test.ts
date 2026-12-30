import { beforeEach, describe, expect, it, vi } from "vitest";

// Records what the catalog API sends. This proves the CLIENT sends the Store; whether the database accepts it
// (membership, role, cross-Store NOT_FOUND) is proven by the pgTAP suites 11 and 12, not here.
const h = vi.hoisted(() => {
  const state = {
    rpc: [] as { fn: string; args: unknown }[],
    ops: [] as {
      table: string;
      op: string;
      payload?: unknown;
      eq: [string, unknown][];
    }[],
    result: { data: [] as unknown, error: null as unknown },
    rpcResult: {
      data: { product_id: "p1" } as unknown,
      error: null as unknown,
    },
  };
  const chain = (table: string, op: string, payload?: unknown) => {
    const rec = { table, op, payload, eq: [] as [string, unknown][] };
    state.ops.push(rec);
    const q: Record<string, unknown> = {};
    for (const m of ["select", "order", "is", "limit"]) q[m] = () => q;
    q.eq = (c: string, v: unknown) => (rec.eq.push([c, v]), q);
    q.single = async () => ({ data: { id: "v-new" }, error: null });
    q.maybeSingle = async () => state.result;
    q.then = (res: (v: unknown) => unknown) =>
      Promise.resolve(state.result).then(res);
    return q;
  };
  return { state, chain };
});
vi.mock("@/shared/lib/supabase", () => ({
  supabase: {
    from: (t: string) => ({
      select: (p?: unknown) => h.chain(t, "select", p),
      insert: (p: unknown) => h.chain(t, "insert", p),
      update: (p: unknown) => h.chain(t, "update", p),
    }),
    rpc: async (fn: string, args: unknown) => (
      h.state.rpc.push({ fn, args }),
      h.state.rpcResult
    ),
  },
}));
vi.mock("@/features/inventory", () => ({
  adjustStock: async (a: unknown) => (
    h.state.rpc.push({ fn: "adjust_stock", args: a }),
    {}
  ),
}));

const {
  addVariant,
  createProduct,
  fetchCatalog,
  setProductActive,
  setVariantActive,
} = await import("./useCatalog");

const A = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  h.state.rpc = [];
  h.state.ops = [];
  h.state.result = { data: [], error: null };
  h.state.rpcResult = { data: { product_id: "p1" }, error: null };
});

describe("catalog API sends the Store", () => {
  it("reads only the active Store's products (a user in two Stores must not see both)", async () => {
    await fetchCatalog(A);
    expect(h.state.ops[0]).toMatchObject({ table: "products", op: "select" });
    expect(h.state.ops[0]?.eq).toContainEqual(["store_id", A]);
  });
  it("create_product passes p_store_id first-class", async () => {
    await createProduct(A, {
      product: { name: "Pin", description: "", categoryId: "" },
      variants: [{ name: "V", sku: "S1", price: 100, stock: 2 }],
    });
    expect(h.state.rpc[0]).toMatchObject({
      fn: "create_product",
      args: { p_store_id: A },
    });
  });
  it("set_product_active / set_variant_active pass p_store_id and the row id", async () => {
    await setProductActive(A, { id: "p9", active: false });
    await setVariantActive(A, { id: "v9", active: true });
    expect(h.state.rpc).toEqual([
      {
        fn: "set_product_active",
        args: { p_store_id: A, p_product_id: "p9", p_active: false },
      },
      {
        fn: "set_variant_active",
        args: { p_store_id: A, p_variant_id: "v9", p_active: true },
      },
    ]);
  });
  it("a direct variant insert carries store_id, and the initial stock goes through adjust_stock with the same Store", async () => {
    await addVariant(A, {
      productId: "p1",
      variant: { name: "V", sku: "S2", price: 100, stock: 3 },
    });
    const ins = h.state.ops.find((o) => o.op === "insert");
    expect(ins).toMatchObject({
      table: "product_variants",
      payload: { store_id: A, product_id: "p1" },
    });
    expect(h.state.rpc[0]).toMatchObject({
      fn: "adjust_stock",
      args: { storeId: A, variantId: "v-new" },
    });
  });
  it("a cross-Store / inaccessible row surfaces the database's NOT_FOUND unchanged (no extra detail added)", async () => {
    h.state.rpcResult = {
      data: null,
      error: { message: "NOT_FOUND", code: "P0001" },
    };
    await expect(
      setVariantActive(A, { id: "other-store-variant", active: true }),
    ).rejects.toMatchObject({
      message: "NOT_FOUND",
    });
  });
});
