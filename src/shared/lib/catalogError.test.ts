import { describe, expect, it } from "vitest";
import { catalogErrorCode, catalogErrorMessage } from "./catalogError";

describe("catalogErrorCode", () => {
  it.each([
    "FORBIDDEN",
    "REASON_REQUIRED",
    "VALIDATION",
    "NOT_FOUND",
    "DUPLICATE_SKU",
    "LAST_ACTIVE_VARIANT",
    "NO_ACTIVE_VARIANT",
    "CATEGORY_INACTIVE",
    "LAST_OWNER",
    "ALREADY_MEMBER",
    "STORE_LIMIT",
  ])("reads the RPC code %s from the message", (code) =>
    expect(catalogErrorCode({ message: code, code: "P0001" })).toBe(code),
  );
  it("maps the case-insensitive SKU index violation", () => {
    expect(
      catalogErrorCode({
        code: "23505",
        message:
          'duplicate key value violates unique constraint "product_variants_sku_ci_key"',
      }),
    ).toBe("DUPLICATE_SKU");
    expect(
      catalogErrorCode({
        code: "23505",
        message:
          'duplicate key value violates unique constraint "product_variants_sku_key"',
      }),
    ).toBe("DUPLICATE_SKU");
  });
  it("maps both category-name unique indexes", () => {
    expect(
      catalogErrorCode({
        code: "23505",
        message: 'violates unique constraint "categories_name_ci_key"',
      }),
    ).toBe("DUPLICATE_CATEGORY");
    expect(
      catalogErrorCode({
        code: "23505",
        message: 'violates unique constraint "categories_name_key"',
      }),
    ).toBe("DUPLICATE_CATEGORY");
  });
  it("maps permission denied", () =>
    expect(
      catalogErrorCode({ code: "42501", message: "permission denied" }),
    ).toBe("FORBIDDEN"));
  it("returns null for unknown or non-object errors", () => {
    expect(
      catalogErrorCode({
        code: "23505",
        message: 'violates "something_else_key"',
      }),
    ).toBeNull();
    expect(catalogErrorCode("nope")).toBeNull();
    expect(catalogErrorCode(null)).toBeNull();
  });
});

describe("catalogErrorMessage", () => {
  it("explains the last-active-variant rule", () => {
    expect(catalogErrorMessage({ message: "LAST_ACTIVE_VARIANT" })).toMatch(
      /at least one active variant/,
    );
  });
  it("never leaks raw database text", () => {
    expect(
      catalogErrorMessage({
        code: "23503",
        message: 'insert or update on table "x" violates foreign key',
      }),
    ).toBe("Something went wrong. Try again.");
  });
  it("recognises network failures", () =>
    expect(catalogErrorMessage(new TypeError("Failed to fetch"))).toMatch(
      /Can't reach the server/,
    ));
});
