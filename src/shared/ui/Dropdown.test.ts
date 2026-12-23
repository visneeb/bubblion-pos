import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Dropdown } from "./Dropdown";

describe("Dropdown", () => {
  const html = renderToStaticMarkup(
    createElement(Dropdown, {
      label: "Actions",
      items: [{ label: "Rename", onSelect: () => {} }],
    }),
  );
  it("renders a collapsed menu button", () => {
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Actions");
  });
  it("does not render the items until opened", () =>
    expect(html).not.toContain("Rename"));
});
