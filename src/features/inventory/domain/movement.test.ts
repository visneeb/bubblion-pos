import { describe, expect, it } from "vitest";
import { formatDelta, formatWhen, movementLabel } from "./movement";

describe("movement", () => {
  it("labels every database movement type", () => {
    for (const t of [
      "initial",
      "sale",
      "cancel_restore",
      "adjust_add",
      "adjust_remove",
      "adjust_set",
    ])
      expect(movementLabel(t)).not.toBe(t);
  });
  it("falls back to the raw type", () =>
    expect(movementLabel("future")).toBe("future"));
  it("formats deltas", () => {
    expect(formatDelta(5)).toBe("+5");
    expect(formatDelta(-3)).toBe("\u22123");
    expect(formatDelta(0)).toBe("0");
  });
});

describe("formatWhen", () => {
  it("uses Bangkok time regardless of the machine zone", () => {
    expect(formatWhen("2026-03-01T17:00:00Z")).toMatch(/^2 Mar 2026,? 00:00$/);
  });
});
