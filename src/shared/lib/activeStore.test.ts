import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { parseScope, storeScope } from "./activeStore";
import { catalogKey } from "./catalogKeys";

describe("query keys carry the Store", () => {
  it("invalidating one Store's catalog leaves the other Store's cache alone", async () => {
    const qc = new QueryClient();
    qc.setQueryData([...catalogKey("A"), "products"], ["a"]);
    qc.setQueryData([...catalogKey("B"), "products"], ["b"]);
    await qc.invalidateQueries({ queryKey: catalogKey("A") });
    expect(
      qc.getQueryState([...catalogKey("A"), "products"])?.isInvalidated,
    ).toBe(true);
    expect(
      qc.getQueryState([...catalogKey("B"), "products"])?.isInvalidated,
    ).toBe(false);
  });
  it("a Store's data is never found under another Store's key", () => {
    const qc = new QueryClient();
    qc.setQueryData([...catalogKey("A"), "products"], ["a"]);
    expect(qc.getQueryData([...catalogKey("B"), "products"])).toBeUndefined();
  });
});

describe("store scope (cart / checkout isolation key)", () => {
  it("round-trips user and Store", () => {
    expect(parseScope(storeScope("u", "s"))).toEqual({
      userId: "u",
      storeId: "s",
    });
  });
  it("different Stores or users never share a scope", () => {
    expect(storeScope("u", "s1")).not.toBe(storeScope("u", "s2"));
    expect(storeScope("u1", "s")).not.toBe(storeScope("u2", "s"));
  });
  it("rejects anything that is not exactly user:store", () => {
    for (const bad of ["", "u", "u:", ":s", "u:s:x"])
      expect(parseScope(bad)).toBeNull();
  });
});
