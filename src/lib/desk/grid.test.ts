import { describe, expect, it } from "vitest";
import {
  GRID,
  MIN_COL,
  bottomRow,
  cellsRect,
  deskMetrics,
  overlaps,
  parseDeskLayout,
  placeWidgets,
  rowsHeight,
  snapMove,
  snapResize,
  type CellRect,
} from "./grid";

const noOverlap = (placed: Record<string, CellRect>) => {
  const spans = Object.values(placed);
  for (let i = 0; i < spans.length; i++) for (let j = i + 1; j < spans.length; j++) expect(overlaps(spans[i], spans[j])).toBe(false);
};

describe("deskMetrics", () => {
  it("fits whole columns and stretches them to the width", () => {
    const m = deskMetrics(1188); // 12 columns of 96 with the last gap spared: (1188 + 12) / 96 = 12.5
    expect(m.cols).toBe(12);
    expect(m.colPitch).toBe(100);
    expect(m.rowPitch).toBe(GRID.row);
    // the last column ends at the edge
    expect(cellsRect({ c: 11, r: 0, w: 1, h: 1 }, m).x + cellsRect({ c: 11, r: 0, w: 1, h: 1 }, m).w).toBe(1188);
  });

  it("has at least one column, whatever the width", () => {
    expect(deskMetrics(0).cols).toBe(1);
    expect(deskMetrics(-5).cols).toBe(1);
    expect(deskMetrics(Number.NaN).cols).toBe(1);
  });
});

describe("cellsRect / rowsHeight", () => {
  const m = deskMetrics(1188);
  it("puts a span in pixels, a gap short on the right and the bottom", () => {
    expect(cellsRect({ c: 2, r: 3, w: 4, h: 2 }, m)).toEqual({ x: 200, y: 144, w: 388, h: 84 });
  });
  it("makes a one-row widget a header's height", () => {
    expect(cellsRect({ c: 0, r: 0, w: 3, h: 1 }, m).h).toBe(36);
  });
  it("measures the desk's height", () => {
    expect(rowsHeight(0, m)).toBe(0);
    expect(rowsHeight(5, m)).toBe(5 * 48 - 12);
    expect(bottomRow([{ c: 0, r: 2, w: 1, h: 3 }, { c: 0, r: 0, w: 1, h: 1 }])).toBe(5);
    expect(bottomRow([])).toBe(0);
  });
});

describe("overlaps", () => {
  it("is true only when the spans share a cell", () => {
    expect(overlaps({ c: 0, r: 0, w: 2, h: 2 }, { c: 1, r: 1, w: 2, h: 2 })).toBe(true);
    expect(overlaps({ c: 0, r: 0, w: 2, h: 2 }, { c: 2, r: 0, w: 2, h: 2 })).toBe(false);
    expect(overlaps({ c: 0, r: 0, w: 2, h: 2 }, { c: 0, r: 2, w: 2, h: 2 })).toBe(false);
  });
});

describe("placeWidgets", () => {
  it("keeps each where it wants when they don't overlap", () => {
    const wants = [
      { id: "a", at: { c: 0, r: 0, w: 4, h: 3 } },
      { id: "b", at: { c: 4, r: 0, w: 4, h: 3 } },
    ];
    expect(placeWidgets(wants, 12)).toEqual({ a: wants[0].at, b: wants[1].at });
  });

  it("moves one that would cover an earlier one to the nearest free spot", () => {
    const placed = placeWidgets(
      [
        { id: "a", at: { c: 0, r: 0, w: 4, h: 3 } },
        { id: "b", at: { c: 1, r: 0, w: 4, h: 3 } },
      ],
      12,
    );
    expect(placed.a).toEqual({ c: 0, r: 0, w: 4, h: 3 });
    expect(placed.b).toEqual({ c: 4, r: 0, w: 4, h: 3 });
  });

  it("goes below everything when the row is full", () => {
    const placed = placeWidgets(
      [
        { id: "a", at: { c: 0, r: 0, w: 6, h: 3 } },
        { id: "b", at: { c: 6, r: 0, w: 6, h: 3 } },
        { id: "c", at: { c: 3, r: 0, w: 6, h: 2 } },
      ],
      12,
    );
    expect(placed.c).toEqual({ c: 3, r: 3, w: 6, h: 2 });
    noOverlap(placed);
  });

  it("brings one off the grid back onto it, no wider than it", () => {
    const placed = placeWidgets(
      [
        { id: "a", at: { c: 10, r: 0, w: 4, h: 2 } },
        { id: "b", at: { c: -3, r: -1, w: 20, h: 2 } },
      ],
      8,
    );
    expect(placed.a).toEqual({ c: 4, r: 0, w: 4, h: 2 });
    expect(placed.b).toEqual({ c: 0, r: 2, w: 8, h: 2 });
  });

  it("never puts one on another, however they want", () => {
    const wants = Array.from({ length: 12 }, (_, i) => ({ id: String(i), at: { c: i % 3, r: i % 2, w: 2 + (i % 4), h: 1 + (i % 5) } }));
    noOverlap(placeWidgets(wants, 9));
    noOverlap(placeWidgets(wants, 1));
  });
});

describe("snapMove / snapResize", () => {
  const m = deskMetrics(1188); // 12 columns of 100 px, rows of 48
  it("snaps a dragged rect to the nearest cell, on the grid", () => {
    const at = { c: 0, r: 0, w: 4, h: 3 };
    expect(snapMove({ x: 240, y: 70 }, at, m)).toEqual({ c: 2, r: 1, w: 4, h: 3 });
    expect(snapMove({ x: -300, y: -50 }, at, m)).toEqual({ c: 0, r: 0, w: 4, h: 3 });
    expect(snapMove({ x: 5000, y: 5000 }, at, m)).toEqual({ c: 8, r: 104, w: 4, h: 3 });
  });

  it("snaps a resized rect to whole cells, at least its least size, within the room right of it", () => {
    const at = { c: 2, r: 1, w: 4, h: 3 };
    expect(snapResize(at, 590, 200, m)).toEqual({ c: 2, r: 1, w: 6, h: 4 });
    expect(snapResize(at, 10, 10, m)).toEqual({ c: 2, r: 1, w: 3, h: 3 });
    expect(snapResize(at, 10, 10, m, { w: 1, h: 1 })).toEqual({ c: 2, r: 1, w: 1, h: 1 });
    expect(snapResize(at, 5000, 100, m).w).toBe(10);
    // (a least size wider than the room: the room)
    expect(snapResize({ c: 10, r: 0, w: 2, h: 3 }, 10, 10, m).w).toBe(2);
  });
});

describe("parseDeskLayout", () => {
  it("reads a stored layout", () => {
    const stored = JSON.stringify({ widgets: { a: { at: { c: 1, r: 2, w: 3, h: 4 }, mode: "collapsed" }, b: { mode: "hidden" } } });
    expect(parseDeskLayout(stored)).toEqual({ widgets: { a: { at: { c: 1, r: 2, w: 3, h: 4 }, mode: "collapsed" }, b: { mode: "hidden" } } });
  });

  it("leaves out what isn't one, never throws", () => {
    for (const bad of [null, undefined, "", "{", "null", "[]", 42, "\"x\"", { widgets: [] }, { widgets: "x" }, { other: 1 }])
      expect(parseDeskLayout(bad)).toEqual({ widgets: {} });
    const mixed = {
      widgets: {
        a: { at: { c: 1.5, r: 0, w: 3, h: 3 }, mode: "open" },
        b: { at: { c: -1, r: 0, w: 3, h: 3 } },
        c: { at: { c: 0, r: 0, w: 0, h: 3 }, mode: "maximized" },
        d: "open",
        e: { at: { c: 0, r: 0, w: 3, h: 3 } },
      },
    };
    expect(parseDeskLayout(mixed)).toEqual({ widgets: { a: { mode: "open" }, e: { at: { c: 0, r: 0, w: 3, h: 3 } } } });
  });

  it("keeps only the widgets asked for", () => {
    expect(parseDeskLayout({ widgets: { a: { mode: "hidden" }, gone: { mode: "hidden" } } }, ["a"])).toEqual({ widgets: { a: { mode: "hidden" } } });
  });
});

describe("deskMetrics with a number of columns", () => {
  it("keeps that many while each is at least MIN_COL wide, else as many as fit", () => {
    expect(deskMetrics(1100, 12).cols).toBe(12);
    expect(deskMetrics(1100, 12).colPitch).toBeCloseTo((1100 + GRID.gap) / 12);
    expect(deskMetrics(600, 12).cols).toBe(Math.floor((600 + GRID.gap) / MIN_COL));
  });
});

describe("deskMetrics with columns laid within a width (#733: a page at full width)", () => {
  it("keeps the columns' width past it, and adds columns of that width", () => {
    const centred = deskMetrics(1104, 12, 1104);
    expect(centred.cols).toBe(12);
    const wide = deskMetrics(2352, 12, 1104);
    expect(wide.colPitch).toBeCloseTo(centred.colPitch);
    expect(wide.cols).toBe(Math.floor((2352 + GRID.gap) / centred.colPitch));
    // narrower than it: as before
    expect(deskMetrics(900, 12, 1104)).toEqual(deskMetrics(900, 12));
    // below one column: as without one
    expect(deskMetrics(2000, 0.5, 1104)).toEqual(deskMetrics(2000, 0.5));
  });
});

