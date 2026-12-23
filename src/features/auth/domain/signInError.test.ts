import { describe, expect, it } from "vitest";
import { signInErrorMessage } from "./signInError";
import { signInSchema } from "./signInSchema";

describe("signInErrorMessage", () => {
  it("does not distinguish unknown email from wrong password", () => {
    expect(signInErrorMessage({ code: "invalid_credentials" })).toBe(
      "Email or password is incorrect.",
    );
  });
  it("maps rate limit and network failures", () => {
    expect(signInErrorMessage({ code: "over_request_rate_limit" })).toMatch(
      /Too many/,
    );
    expect(
      signInErrorMessage({ name: "AuthRetryableFetchError", status: 0 }),
    ).toMatch(/Cannot reach/);
  });
  it("falls back to a generic message", () => {
    expect(signInErrorMessage({ code: "weird" })).toBe(
      "Could not sign in. Try again.",
    );
  });
});

describe("signInSchema", () => {
  it("trims the email and requires a password", () => {
    expect(
      signInSchema.safeParse({ email: "  a@b.co ", password: "x" }).data?.email,
    ).toBe("a@b.co");
    expect(
      signInSchema.safeParse({ email: "nope", password: "x" }).success,
    ).toBe(false);
    expect(
      signInSchema.safeParse({ email: "a@b.co", password: "" }).success,
    ).toBe(false);
  });
});
