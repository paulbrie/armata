import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FoldedList } from "./battle-replay";

const rows = (count: number) => Array.from({ length: count }, (_, k) => ({ key: String(k), title: `row ${k}`, content: createElement("span", null, `row ${k}`) }));
const render = (count: number) => renderToStaticMarkup(createElement(FoldedList, { label: "Kills", heading: "Kills", rows: rows(count), empty: "None yet." }));
const boxOf = (html: string) => /<ul class="([^"]*)"/.exec(html)?.[1] ?? "";

describe("a folded list (kills, targeting now)", () => {
  it("keeps its box six lines high whatever it holds: none, a few, many", () => {
    for (const count of [0, 3, 6, 20]) {
      expect(boxOf(render(count))).toContain("h-[7.75rem]");
      expect(boxOf(render(count))).toContain("overflow-hidden");
    }
  });

  it("shows its first six rows, each on one line with its whole text in its title, and offers them all", () => {
    const html = render(20);
    expect(html.match(/<li /g)).toHaveLength(6);
    expect(html).toContain('title="row 5"');
    expect(html).not.toContain(">row 6<");
    expect(html).toContain("Show all (20)");
    expect(html).toMatch(/<li class="[^"]*truncate/);
    // six rows or fewer: nothing to open
    expect(render(6)).not.toContain("Show all");
    expect(render(0)).toContain("None yet.");
  });
});
