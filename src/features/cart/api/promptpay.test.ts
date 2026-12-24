import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  setting: {
    data: { promptpay_qr_url: null as string | null },
    error: null as unknown,
  },
  signed: {
    data: { signedUrl: "https://signed.test/x" } as {
      signedUrl: string;
    } | null,
    error: null as unknown,
  },
  sign: vi.fn(),
  bucket: vi.fn(),
}));
vi.mock("@/shared/lib/supabase", () => ({
  supabase: {
    from: () => ({ select: () => ({ maybeSingle: async () => h.setting }) }),
    storage: {
      from: (b: string) => {
        h.bucket(b);
        return {
          createSignedUrl: async (p: string, ttl: number) => (
            h.sign(p, ttl),
            h.signed
          ),
        };
      },
    },
  },
}));
const { fetchPromptPayQr, QR_URL_TTL_S } = await import("./promptpay");

beforeEach(() => {
  h.sign.mockReset();
  h.bucket.mockReset();
  h.setting = { data: { promptpay_qr_url: null }, error: null };
  h.signed = { data: { signedUrl: "https://signed.test/x" }, error: null };
});

describe("fetchPromptPayQr", () => {
  it("path exists: signs it in the private store-assets bucket", async () => {
    h.setting = { data: { promptpay_qr_url: "promptpay/qr.png" }, error: null };
    await expect(fetchPromptPayQr()).resolves.toEqual({
      kind: "ready",
      url: "https://signed.test/x",
    });
    expect(h.bucket).toHaveBeenCalledWith("store-assets");
    expect(h.sign).toHaveBeenCalledWith("promptpay/qr.png", QR_URL_TTL_S);
  });
  it("path missing: reports missing and never signs anything", async () => {
    await expect(fetchPromptPayQr()).resolves.toEqual({ kind: "missing" });
    expect(h.sign).not.toHaveBeenCalled();
  });
  it("no settings row at all is missing too", async () => {
    h.setting = { data: null as never, error: null };
    await expect(fetchPromptPayQr()).resolves.toEqual({ kind: "missing" });
  });
  it("a URL or traversal in the setting is invalid and never signed", async () => {
    for (const v of ["https://evil.test/q.png", "../x.png"]) {
      h.setting = { data: { promptpay_qr_url: v }, error: null };
      await expect(fetchPromptPayQr()).resolves.toEqual({ kind: "invalid" });
    }
    expect(h.sign).not.toHaveBeenCalled();
  });
  it("signed URL failure throws (the UI shows an error, never a fallback QR)", async () => {
    h.setting = { data: { promptpay_qr_url: "qr.png" }, error: null };
    h.signed = { data: null, error: { message: "Object not found" } };
    await expect(fetchPromptPayQr()).rejects.toBeTruthy();
    h.signed = { data: null, error: null };
    await expect(fetchPromptPayQr()).rejects.toThrow();
  });
  it("settings read failure throws", async () => {
    h.setting = { data: null as never, error: { message: "boom" } };
    await expect(fetchPromptPayQr()).rejects.toBeTruthy();
  });
});
