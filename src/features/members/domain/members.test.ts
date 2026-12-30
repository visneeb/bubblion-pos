import { describe, expect, it } from "vitest";
import {
  costsOwnAccess,
  filterMembers,
  memberInitial,
  isLastActiveOwner,
  memberName,
  otherRole,
  parseMembers,
  wouldRemoveLastOwner,
  type Member,
} from "./members";

const m = (id: string, role: Member["role"], is_active = true): Member => ({
  user_id: id,
  display_name: id,
  role,
  is_active,
  profile_active: true,
  created_at: "2026-01-01T00:00:00Z",
});

describe("parseMembers", () => {
  it("accepts the RPC shape and rejects anything else", () => {
    expect(parseMembers([m("a", "owner")])).toHaveLength(1);
    expect(() => parseMembers([{ user_id: "a" }])).toThrow();
    expect(() => parseMembers([{ ...m("a", "owner"), role: "admin" }])).toThrow();
    expect(() => parseMembers(null)).toThrow();
  });
});

describe("last active Owner", () => {
  it("is the only active Owner, and an inactive Owner does not count", () => {
    expect(isLastActiveOwner([m("a", "owner"), m("b", "seller")], "a")).toBe(true);
    expect(isLastActiveOwner([m("a", "owner"), m("b", "owner")], "a")).toBe(false);
    expect(isLastActiveOwner([m("a", "owner"), m("b", "owner", false)], "a")).toBe(true);
    expect(isLastActiveOwner([m("a", "owner"), m("b", "seller")], "b")).toBe(false);
    expect(isLastActiveOwner([], "a")).toBe(false);
  });
  it("only a change that removes Owner access is blocked", () => {
    const list = [m("a", "owner"), m("b", "seller")];
    const a = list[0] as Member;
    expect(wouldRemoveLastOwner(list, a, { role: "seller" })).toBe(true);
    expect(wouldRemoveLastOwner(list, a, { active: false })).toBe(true);
    expect(wouldRemoveLastOwner(list, a, { role: "owner" })).toBe(false);
    expect(wouldRemoveLastOwner(list, list[1] as Member, { active: false })).toBe(false);
  });
});

describe("costsOwnAccess", () => {
  it("is true only for stepping down or deactivating yourself", () => {
    const a = m("a", "owner");
    expect(costsOwnAccess(a, "a", { role: "seller" })).toBe(true);
    expect(costsOwnAccess(a, "a", { active: false })).toBe(true);
    expect(costsOwnAccess(a, "a", { role: "owner" })).toBe(false);
    expect(costsOwnAccess(a, "b", { role: "seller" })).toBe(false);
  });
});

describe("labels", () => {
  it("falls back for an empty name and flips the role", () => {
    expect(memberName({ display_name: "  " })).toBe("Unnamed member");
    expect(memberName({ display_name: " Hana " })).toBe("Hana");
    expect(otherRole("owner")).toBe("seller");
    expect(otherRole("seller")).toBe("owner");
  });
});

describe("filter and initial", () => {
  const list = [m("a", "owner"), m("b", "seller", false), m("c", "seller")];
  it("splits active from disabled", () => {
    expect(filterMembers(list, "all")).toHaveLength(3);
    expect(filterMembers(list, "active").map((x) => x.user_id)).toEqual(["a", "c"]);
    expect(filterMembers(list, "disabled").map((x) => x.user_id)).toEqual(["b"]);
  });
  it("takes the first letter, with a fallback", () => {
    expect(memberInitial({ display_name: " hana" })).toBe("H");
    expect(memberInitial({ display_name: "" })).toBe("U");
  });
});
