import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Select } from "./Select";

const options = [
  { value: "", label: "All categories" },
  { value: "p", label: "Pins" },
  { value: "x", label: "Pins2", tag: "Inactive", disabled: true },
];
const render = (props: Partial<Parameters<typeof Select>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(Select, {
      value: "p",
      onChange: () => {},
      options,
      ...props,
    }),
  );

describe("Select", () => {
  it("shows the selected label on a collapsed listbox trigger", () => {
    const html = render();
    expect(html).toContain('aria-haspopup="listbox"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("Pins");
    expect(html).not.toContain("All categories");
  });
  it("falls back to the placeholder when no option matches", () => {
    expect(
      render({
        value: "",
        options: options.slice(1),
        placeholder: "Choose a reason…",
      }),
    ).toContain("Choose a reason…");
  });
  it("uses the pill shape for filters and the rounded field shape for forms", () => {
    expect(render({ variant: "pill" })).toContain("rounded-full");
    expect(render()).not.toContain("rounded-full");
  });
  it("renders no options until opened", () =>
    expect(render()).not.toContain('role="option"'));
});
