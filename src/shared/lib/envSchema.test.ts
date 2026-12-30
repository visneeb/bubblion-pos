import { describe, expect, it } from "vitest";
import { isLocalSupabaseUrl } from "./envSchema";

describe("isLocalSupabaseUrl", () => {
  it.each([
    "http://127.0.0.1:54321",
    "http://localhost:54321",
    "http://LOCALHOST:54321/",
    "http://127.0.0.1:54321/rest/v1",
  ])("accepts the local stack: %s", (u) => {
    expect(isLocalSupabaseUrl(u)).toBe(true);
  });

  it.each([
    "https://abcdefghijklmnop.supabase.co",
    "https://127.0.0.1:54321", // wrong scheme
    "http://127.0.0.1", // wrong (default) port
    "http://127.0.0.1:54322", // the database port, not the API
    "http://127.0.0.1.evil.com:54321", // look-alike host
    "http://127.0.0.1:54321@evil.com", // credentials trick: the real host is evil.com
    "http://user:pw@127.0.0.1:54321", // credentials in the URL
    "http://0.0.0.0:54321",
    "http://[::1]:54321",
    "http://192.168.1.10:54321",
    "",
    "not a url",
  ])("rejects %j", (u) => {
    expect(isLocalSupabaseUrl(u)).toBe(false);
  });
});
