import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  ops: [] as { op: string; payload?: unknown; eq: [string, unknown][] }[],
}));
vi.mock("@/shared/lib/supabase", () => ({
  supabase: {
    from: () => {
      const mk = (op: string, payload?: unknown) => {
        const rec = { op, payload, eq: [] as [string, unknown][] };
        h.ops.push(rec);
        const q: Record<string, unknown> = {};
        q.eq = (c: string, v: unknown) => (rec.eq.push([c, v]), q);
        q.order = () => q;
        q.then = (res: (v: unknown) => unknown) =>
          Promise.resolve({ data: [], error: null }).then(res);
        return q;
      };
      return {
        select: () => mk("select"),
        insert: (p: unknown) => mk("insert", p),
      };
    },
  },
}));

const { createCategory, fetchCategories } = await import("./useCategories");
const A = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  h.ops = [];
});

describe("categories API sends the Store", () => {
  it("lists only the active Store's categories", async () => {
    await fetchCategories(A);
    expect(h.ops[0]?.eq).toContainEqual(["store_id", A]);
  });
  it("a direct insert carries store_id (the column is client-supplied and then immutable)", async () => {
    await createCategory(A, "Pins");
    expect(h.ops[0]).toMatchObject({
      op: "insert",
      payload: { name: "Pins", store_id: A },
    });
  });
});
