import { beforeEach, describe, expect, it, vi } from "vitest";

// A tiny fake of the one settings row + the bucket, so the real saveImage/removeImage sequences run end to end.
const db = vi.hoisted(() => ({
  setting: null as string | null,
  objects: new Set<string>(),
  failUpload: false,
  failUpdate: false,
  failRemove: false,
  denyUpdate: false, // RLS: a seller's update matches no rows
  uploads: [] as { path: string; upsert: unknown }[],
  filters: [] as string[],
  storeFilters: [] as string[],
  initCalls: [] as string[],
  initError: null as Error | null,
}));
const STORE = "33333333-3333-4333-8333-333333333333";
vi.mock("@/shared/lib/supabase", () => ({
  supabase: {
    rpc: async (fn: string, args: { p_store_id: string }) => {
      if (fn === "init_store_settings") db.initCalls.push(args.p_store_id);
      return { data: {}, error: db.initError };
    },
    from: () => ({
      update: (v: { promptpay_qr_url: string | null }) => {
        let expected: string | null | undefined; // undefined = no compare-and-set filter was applied
        const q = {
          eq: (c: string, value: unknown) => {
            if (c === "store_id") db.storeFilters.push(String(value));
            if (c === "promptpay_qr_url") {
              expected = value as string;
              db.filters.push(`eq:${String(value)}`);
            }
            return q;
          },
          is: () => {
            expected = null;
            db.filters.push("is:null");
            return q;
          },
          select: async () => {
            if (db.failUpdate) return { data: null, error: new Error("boom") };
            if (db.denyUpdate) return { data: [], error: null }; // RLS: no rows visible
            const matches = expected !== undefined && db.setting === expected;
            if (matches) db.setting = v.promptpay_qr_url;
            return { data: matches ? [{ store_id: STORE }] : [], error: null };
          },
        };
        return q;
      },
    }),
    storage: {
      from: () => ({
        upload: async (path: string, _b: Blob, o: { upsert?: boolean }) => {
          db.uploads.push({ path, upsert: o.upsert });
          if (db.failUpload) return { error: new Error("upload failed") };
          db.objects.add(path);
          return { error: null };
        },
        remove: async ([p]: string[]) => {
          if (db.failRemove) return { data: [], error: new Error("nope") };
          // the database refuses to delete an object the setting still references
          if (p === db.setting) return { data: [], error: null };
          const had = db.objects.delete(p as string);
          return { data: had ? [{ name: p }] : [], error: null };
        },
      }),
    },
  },
}));
vi.mock("@/features/cart", () => ({
  QR_URL_TTL_S: 300,
  qrPath: vi.fn(),
  signQrPath: vi.fn(),
}));

const { qrDeps, createQrActions } = await import("./qr");

const OLD = `${STORE}/promptpay/eeeeeeee-2222-4222-8222-222222222222.webp`;
const image = {
  blob: new Blob(["x"], { type: "image/webp" }),
  ext: "webp" as const,
  width: 1,
  height: 1,
};
const ctl = { isCancelled: () => false };
let n = 0;
const nextId = () => `dddddddd-1111-4111-8111-${String(++n).padStart(12, "0")}`;
const actions = (refresh = vi.fn(async () => {})) => {
  const deps = { ...qrDeps(STORE), newId: nextId };
  return { refresh, ...createQrActions(STORE, deps, refresh) };
};

beforeEach(() => {
  Object.assign(db, {
    setting: null,
    objects: new Set<string>(),
    failUpload: false,
    failUpdate: false,
    failRemove: false,
    denyUpdate: false,
    initCalls: [] as string[],
    initError: null,
    uploads: [],
    filters: [],
    storeFilters: [],
  });
  n = 0;
});

describe("QR save (upload -> compare-and-set -> delete old)", () => {
  it("first upload: unique non-overwriting object, setting set, nothing deleted, query refreshed", async () => {
    const a = actions();
    const out = await a.save(image, null, ctl);
    expect(out.status).toBe("saved");
    expect(db.setting).toMatch(/^[0-9a-f-]{36}\/promptpay\/[0-9a-f-]{36}\.webp$/);
    expect(db.uploads).toEqual([{ path: db.setting, upsert: false }]);
    expect(db.filters).toEqual(["is:null"]);
    expect(a.refresh).toHaveBeenCalledTimes(1);
  });

  it("initialises the Store's settings row (idempotent RPC) before the compare-and-set", async () => {
    const a = actions();
    await a.save(image, null, ctl);
    expect(db.initCalls).toEqual([STORE]);
  });

  it("if the initialisation is refused nothing is committed and the new object is cleaned up", async () => {
    db.initError = new Error("FORBIDDEN");
    const a = actions();
    await expect(a.save(image, null, ctl)).rejects.toThrow("FORBIDDEN");
    expect(db.setting).toBeNull();
    expect(db.objects.size).toBe(0);
  });

  it("replacement: new object first, setting moves, the OLD object is deleted afterwards", async () => {
    db.setting = OLD;
    db.objects.add(OLD);
    const a = actions();
    const out = await a.save(image, OLD, ctl);
    expect(out).toMatchObject({ status: "saved", cleanupFailed: false });
    expect(db.setting).not.toBe(OLD);
    expect(db.objects.has(OLD)).toBe(false);
    expect(db.objects.has(db.setting as string)).toBe(true);
    expect(db.filters).toEqual([`eq:${OLD}`]);
    expect(a.refresh).toHaveBeenCalledTimes(1);
  });

  it("upload failure: the old QR and setting are untouched, no refresh", async () => {
    db.setting = OLD;
    db.objects.add(OLD);
    db.failUpload = true;
    const a = actions();
    await expect(a.save(image, OLD, ctl)).rejects.toMatchObject({
      code: "UPLOAD_FAILED",
    });
    expect(db.setting).toBe(OLD);
    expect([...db.objects]).toEqual([OLD]);
    expect(a.refresh).not.toHaveBeenCalled();
  });

  it("database update failure: setting unchanged, the new unreferenced object is removed, old QR intact", async () => {
    db.setting = OLD;
    db.objects.add(OLD);
    db.failUpdate = true;
    const a = actions();
    await expect(a.save(image, OLD, ctl)).rejects.toThrow("boom");
    expect(db.setting).toBe(OLD);
    expect([...db.objects]).toEqual([OLD]);
    expect(a.refresh).not.toHaveBeenCalled();
  });

  it("a non-owner's update matches no rows: reported as changed, new object cleaned up", async () => {
    db.setting = OLD;
    db.objects.add(OLD);
    db.denyUpdate = true;
    await expect(actions().save(image, OLD, ctl)).rejects.toMatchObject({
      code: "IMAGE_CHANGED",
    });
    expect(db.setting).toBe(OLD);
    expect([...db.objects]).toEqual([OLD]);
  });

  it("cleanup failure after a successful save keeps the new setting and reports it", async () => {
    db.setting = OLD;
    db.objects.add(OLD);
    const a = actions();
    // only the post-commit delete fails: flip the flag once the setting has moved
    const deps = qrDeps(STORE);
    const failing = {
      ...deps,
      newId: nextId,
      remove: async (p: string) => (p === OLD ? false : deps.remove(p)),
    };
    const out = await createQrActions(STORE, failing, a.refresh).save(image, OLD, ctl);
    expect(out).toMatchObject({ status: "saved", cleanupFailed: true });
    expect(db.setting).not.toBe(OLD);
    expect(db.objects.has(db.setting as string)).toBe(true);
  });

  it("concurrent replacement: the first commit wins, the stale one is rejected and removes only its own object", async () => {
    db.setting = OLD;
    db.objects.add(OLD);
    const first = actions();
    const second = actions();
    const r = await Promise.allSettled([
      first.save(image, OLD, ctl),
      second.save(image, OLD, ctl),
    ]);
    const ok = r.filter((x) => x.status === "fulfilled");
    const bad = r.filter((x) => x.status === "rejected");
    expect(ok).toHaveLength(1);
    expect(bad).toHaveLength(1);
    expect((bad[0] as PromiseRejectedResult).reason).toMatchObject({
      code: "IMAGE_CHANGED",
    });
    expect(db.objects.has(db.setting as string)).toBe(true); // the winner's file exists and is referenced
    expect(db.objects.size).toBe(1); // old and the loser's file are gone
    expect(
      first.refresh.mock.calls.length + second.refresh.mock.calls.length,
    ).toBe(1);
  });

  it("cancelled before upload: nothing is sent", async () => {
    const a = actions();
    const out = await a.save(image, null, { isCancelled: () => true });
    expect(out).toEqual({ status: "cancelled" });
    expect(db.uploads).toHaveLength(0);
  });
});

describe("QR remove", () => {
  it("sets the setting to NULL first (compare-and-set), then deletes the object, then refreshes", async () => {
    db.setting = OLD;
    db.objects.add(OLD);
    const a = actions();
    const out = await a.remove(OLD);
    expect(out).toEqual({ cleanupFailed: false });
    expect(db.setting).toBeNull();
    expect(db.objects.has(OLD)).toBe(false);
    expect(a.refresh).toHaveBeenCalledTimes(1);
  });

  it("cleanup failure: setting is already cleared and the failure is reported", async () => {
    db.setting = OLD;
    db.objects.add(OLD);
    db.failRemove = true;
    const out = await actions().remove(OLD);
    expect(out).toEqual({ cleanupFailed: true });
    expect(db.setting).toBeNull();
  });

  it("stale remove (setting changed meanwhile): nothing is cleared or deleted", async () => {
    const other = `${STORE}/promptpay/ffffffff-3333-4333-8333-333333333333.webp`;
    db.setting = other;
    db.objects.add(OLD).add(other);
    await expect(actions().remove(OLD)).rejects.toMatchObject({
      code: "IMAGE_CHANGED",
    });
    expect(db.setting).toBe(other);
    expect(db.objects.has(other)).toBe(true);
  });

  it("never reports success for a still-referenced object (the database refuses the delete)", async () => {
    db.setting = OLD;
    db.objects.add(OLD);
    expect(await qrDeps(STORE).remove(OLD)).toBe(false);
    expect(db.objects.has(OLD)).toBe(true);
  });

  it("new objects are written under the Store, and the setting update is limited to that Store", async () => {
    const a = actions();
    const out = await a.save(image, null, ctl);
    expect(out.status).toBe("saved");
    expect(db.uploads.every((u) => u.path.startsWith(`${STORE}/promptpay/`))).toBe(true);
    expect(db.setting?.startsWith(`${STORE}/promptpay/`)).toBe(true);
    expect(db.storeFilters).toEqual([STORE]);
  });

  it("the pre-M5 legacy test object is never deleted", async () => {
    const legacy = "promptpay/test-qr.png";
    db.objects.add(legacy);
    expect(await qrDeps(STORE).remove(legacy)).toBe(true);
    expect(db.objects.has(legacy)).toBe(true);
  });
});
