import { describe, expect, it } from "vitest";
import { EMPTY_LAYOUT, overlaps, type DeskLayout } from "./grid";
import { arrange, fitsGrid, foldWidget, fullAt, modeOf, placeLead, shownAt, showWidget, stackOrder, unfoldWidget, withMode, type DeskSpec } from "./layout";

const specs: DeskSpec[] = [
  { id: "battle", defaultAt: { c: 0, r: 0, w: 6, h: 8 } },
  { id: "training", defaultAt: { c: 6, r: 0, w: 6, h: 4 } },
  { id: "network", defaultAt: { c: 6, r: 4, w: 6, h: 4 } },
  { id: "bridge", defaultAt: { c: 0, r: 0, w: 4, h: 4 }, hiddenByDefault: true },
];

const noOverlap = (placed: Record<string, { c: number; r: number; w: number; h: number }>) => {
  const spans = Object.values(placed);
  for (let i = 0; i < spans.length; i++) for (let j = i + 1; j < spans.length; j++) expect(overlaps(spans[i], spans[j])).toBe(false);
};

describe("modes and spans", () => {
  it("defaults: open, or hidden by default", () => {
    expect(modeOf(EMPTY_LAYOUT, specs[0])).toBe("open");
    expect(modeOf(EMPTY_LAYOUT, specs[3])).toBe("hidden");
    expect(modeOf(withMode(EMPTY_LAYOUT, "bridge", "open"), specs[3])).toBe("open");
  });

  it("a folded widget takes its header's row; it unfolds to its full height", () => {
    const folded = withMode(EMPTY_LAYOUT, "training", "collapsed");
    expect(shownAt(folded, specs[1])).toEqual({ c: 6, r: 0, w: 6, h: 1 });
    expect(fullAt(folded, specs[1])).toEqual({ c: 6, r: 0, w: 6, h: 4 });
  });

  it("never under its least size", () => {
    const layout: DeskLayout = { widgets: { training: { at: { c: 0, r: 0, w: 1, h: 1 } } } };
    expect(fullAt(layout, specs[1])).toEqual({ c: 0, r: 0, w: 3, h: 3 });
    expect(fullAt(layout, { ...specs[1], minW: 1, minH: 2 })).toEqual({ c: 0, r: 0, w: 1, h: 2 });
  });
});

describe("stackOrder", () => {
  it("reads the defaults top to bottom, then left to right, ties as given", () => {
    expect(stackOrder(specs).map((s) => s.id)).toEqual(["battle", "bridge", "training", "network"]);
  });
});

describe("arrange", () => {
  it("places the shown widgets at their defaults, none hidden", () => {
    expect(arrange(specs, EMPTY_LAYOUT, 12)).toEqual({
      battle: { c: 0, r: 0, w: 6, h: 8 },
      training: { c: 6, r: 0, w: 6, h: 4 },
      network: { c: 6, r: 4, w: 6, h: 4 },
    });
  });

  it("lets the lead win its spot, the others out of its way", () => {
    const placed = arrange(specs, EMPTY_LAYOUT, 12, { id: "network", at: { c: 3, r: 0, w: 6, h: 4 } });
    expect(placed.network).toEqual({ c: 3, r: 0, w: 6, h: 4 });
    noOverlap(placed);
  });
});

describe("placeLead", () => {
  it("remembers the whole arrangement, a folded one at its full height", () => {
    const folded = withMode(EMPTY_LAYOUT, "training", "collapsed");
    const next = placeLead(specs, folded, 12, "network", { c: 6, r: 1, w: 6, h: 4 });
    expect(next.widgets.network.at).toEqual({ c: 6, r: 1, w: 6, h: 4 });
    expect(next.widgets.training).toEqual({ mode: "collapsed", at: { c: 6, r: 0, w: 6, h: 4 } });
    expect(next.widgets.battle.at).toEqual({ c: 0, r: 0, w: 6, h: 8 });
    expect(next.widgets.bridge).toBeUndefined();
  });

  it("a folded widget moved keeps its full height to unfold to", () => {
    const folded = withMode(EMPTY_LAYOUT, "training", "collapsed");
    const next = placeLead(specs, folded, 12, "training", { c: 0, r: 8, w: 6, h: 1 });
    expect(next.widgets.training.at).toEqual({ c: 0, r: 8, w: 6, h: 4 });
  });
});

describe("showWidget", () => {
  it("puts a hidden one back at the nearest free spot, the others where they were", () => {
    const next = showWidget(specs, EMPTY_LAYOUT, "bridge", 12);
    expect(modeOf(next, specs[3])).toBe("open");
    const placed = arrange(specs, next, 12);
    expect(placed.battle).toEqual({ c: 0, r: 0, w: 6, h: 8 });
    expect(placed.training).toEqual({ c: 6, r: 0, w: 6, h: 4 });
    expect(placed.network).toEqual({ c: 6, r: 4, w: 6, h: 4 });
    expect(placed.bridge).toEqual({ c: 0, r: 8, w: 4, h: 4 });
  });

  it("stacked, only changes its mode", () => {
    expect(showWidget(specs, EMPTY_LAYOUT, "bridge", null)).toEqual({ widgets: { bridge: { mode: "open" } } });
  });

  it("ignores an unknown widget", () => {
    expect(showWidget(specs, EMPTY_LAYOUT, "nope", 12)).toBe(EMPTY_LAYOUT);
  });
});

describe("unfoldWidget", () => {
  it("unfolds in place, the one put in its room moved out of its way", () => {
    let layout = withMode(EMPTY_LAYOUT, "training", "collapsed");
    // the network moved up under the folded training's header
    layout = placeLead(specs, layout, 12, "network", { c: 6, r: 1, w: 6, h: 4 });
    const next = unfoldWidget(specs, layout, "training", 12);
    expect(modeOf(next, specs[1])).toBe("open");
    const placed = arrange(specs, next, 12);
    expect(placed.training).toEqual({ c: 6, r: 0, w: 6, h: 4 });
    noOverlap(placed);
  });
});

describe("folding and unfolding (#773)", () => {
  // the training page's first rows: a wide card over another, a column beside them, and one under both
  const desk: DeskSpec[] = [
    { id: "battle", defaultAt: { c: 0, r: 0, w: 8, h: 16 } },
    { id: "training", defaultAt: { c: 8, r: 0, w: 4, h: 16 } },
    { id: "chain", defaultAt: { c: 0, r: 16, w: 8, h: 12 } },
    { id: "commander", defaultAt: { c: 8, r: 16, w: 4, h: 12 } },
    { id: "charts", defaultAt: { c: 6, r: 28, w: 6, h: 10 } },
    { id: "progress", defaultAt: { c: 0, r: 28, w: 6, h: 9 } },
  ];

  it("moves the cards under a folded one up into its rows, those beside it stay", () => {
    const next = foldWidget(desk, EMPTY_LAYOUT, "battle", 12);
    expect(modeOf(next, desk[0])).toBe("collapsed");
    const placed = arrange(desk, next, 12);
    expect(placed.battle).toEqual({ c: 0, r: 0, w: 8, h: 1 });
    expect(placed.chain).toEqual({ c: 0, r: 1, w: 8, h: 12 });
    // under the chain in turn, as far as the commander beside lets it
    expect(placed.progress).toEqual({ c: 0, r: 13, w: 6, h: 9 });
    expect(placed.training).toEqual({ c: 8, r: 0, w: 4, h: 16 });
    expect(placed.commander).toEqual({ c: 8, r: 16, w: 4, h: 12 });
    // (it would cover the commander higher up)
    expect(placed.charts).toEqual({ c: 6, r: 28, w: 6, h: 10 });
    noOverlap(placed);
    // it unfolds to its full height
    expect(fullAt(next, desk[0]).h).toBe(16);
  });

  it("moves them back down when it unfolds", () => {
    const folded = foldWidget(desk, EMPTY_LAYOUT, "battle", 12);
    const next = unfoldWidget(desk, folded, "battle", 12);
    expect(modeOf(next, desk[0])).toBe("open");
    expect(arrange(desk, next, 12)).toEqual(arrange(desk, EMPTY_LAYOUT, 12));
  });

  it("folds a card in a column: the column closes up, then opens again", () => {
    const folded = foldWidget(desk, EMPTY_LAYOUT, "training", 12);
    const placed = arrange(desk, folded, 12);
    expect(placed.commander).toEqual({ c: 8, r: 1, w: 4, h: 12 });
    // the charts reach under the chain too: no higher than its bottom
    expect(placed.charts).toEqual({ c: 6, r: 28, w: 6, h: 10 });
    noOverlap(placed);
    expect(arrange(desk, unfoldWidget(desk, folded, "training", 12), 12)).toEqual(arrange(desk, EMPTY_LAYOUT, 12));
  });

  it("stacked, only changes its mode", () => {
    expect(foldWidget(desk, EMPTY_LAYOUT, "battle", null)).toEqual(withMode(EMPTY_LAYOUT, "battle", "collapsed"));
  });
});

describe("fitsGrid", () => {
  it("is false when a shown widget is wider than the grid", () => {
    expect(fitsGrid(specs, EMPTY_LAYOUT, 12)).toBe(true);
    expect(fitsGrid(specs, EMPTY_LAYOUT, 5)).toBe(false);
    // (a hidden one doesn't count)
    const onlyBridge = { widgets: { battle: { mode: "hidden" as const }, training: { mode: "hidden" as const }, network: { mode: "hidden" as const } } };
    expect(fitsGrid(specs, onlyBridge, 5)).toBe(true);
  });
});
