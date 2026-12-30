import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ calls: [] as { fn: string; args: unknown }[] }));
vi.mock("@/shared/lib/supabase", () => ({
  supabase: {
    rpc: async (fn: string, args: unknown) => (
      h.calls.push({ fn, args }),
      { data: { variant_id: "v1", stock: 5 }, error: null }
    ),
  },
}));

const { adjustStock } = await import("./useStock");

beforeEach(() => {
  h.calls = [];
});

describe("adjust_stock", () => {
  it("passes the Store along with the row id (the database re-checks the row belongs to it)", async () => {
    await adjustStock({
      storeId: "s1",
      variantId: "v1",
      mode: "add",
      quantity: 2,
      reason: "x",
    });
    expect(h.calls[0]).toEqual({
      fn: "adjust_stock",
      args: {
        p_store_id: "s1",
        p_variant_id: "v1",
        p_mode: "add",
        p_quantity: 2,
        p_reason: "x",
      },
    });
  });
});
