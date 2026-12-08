import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import RouteChoices from "../src/RouteChoices";

const choices = [
  { index: null, minutes: 15, note: "Recommended" },
  { index: 0, minutes: 19, note: "Dock at Wells St & Huron St" },
  { index: 1, minutes: 19, note: "Dock at Wells St & Walton St" },
];
const render = (selected: number | null) =>
  renderToStaticMarkup(
    <RouteChoices choices={choices} selected={selected} onPick={() => {}} />,
  );

describe("RouteChoices", () => {
  it("keeps the recommended route among the choices", () => {
    const html = render(0);
    expect(html).toContain("Recommended");
    expect(html.match(/<button/g)).toHaveLength(3);
  });

  it("marks exactly the route on screen as chosen", () => {
    const html = render(0);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toMatch(
      /aria-pressed="true"[^>]*title="Dock at Wells St &amp; Huron St"/,
    );
    expect(render(null)).toMatch(/aria-pressed="true"[^>]*title="Recommended"/);
  });

  it("marks a weaker route with a small warning, keeping its name", () => {
    const html = renderToStaticMarkup(
      <RouteChoices
        choices={[
          { index: null, minutes: 24, note: "Recommended" },
          {
            index: 0,
            minutes: 20,
            note: "Dock at your destination",
            warn: "may fill up",
          },
        ]}
        selected={null}
        onPick={() => {}}
      />,
    );
    expect(html.match(/choice-warn/g)).toHaveLength(1);
    expect(html).toContain('title="Dock at your destination · may fill up"');
    expect(html).toContain("Dock at your destination</small>");
  });

  it("renders nothing without a choice to make", () => {
    expect(
      renderToStaticMarkup(
        <RouteChoices choices={[]} selected={null} onPick={() => {}} />,
      ),
    ).toBe("");
  });
});
