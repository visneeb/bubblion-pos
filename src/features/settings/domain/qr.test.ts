import { describe, expect, it } from "vitest";
import { canManageQr, LEGACY_QR_PATH, qrObjectPath } from "./qr";

// Same pattern as the CHECK constraint and Storage insert policy (migration 20260101000500).
const DB_PATH =
  /^promptpay\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg)$/;
const ID = "dddddddd-1111-4111-8111-111111111111";

describe("qr domain", () => {
  it("builds immutable paths the database accepts", () => {
    expect(qrObjectPath(ID, "webp")).toBe(`promptpay/${ID}.webp`);
    expect(DB_PATH.test(qrObjectPath(ID, "webp"))).toBe(true);
    expect(DB_PATH.test(qrObjectPath(ID, "jpg"))).toBe(true);
    expect(DB_PATH.test(LEGACY_QR_PATH)).toBe(false); // legacy is a separate, exact exception
  });
  it("only an active owner manages the QR", () => {
    expect(canManageQr({ role: "owner", is_active: true })).toBe(true);
    expect(canManageQr({ role: "owner", is_active: false })).toBe(false);
    expect(canManageQr({ role: "seller", is_active: true })).toBe(false);
  });
});
