/**
 * The organisable desk's grid (components/desk/desk.tsx): widgets on a grid of columns that fill the desk's width and
 * rows without end (the desk grows downwards and the page scrolls). Pure (no React, no DOM), so it is unit-tested; the
 * component measures, stores and draws. The ideas are the admin home's widgets (its lib/desktop.ts).
 */

/** A spot on the grid: column c (from the left), row r (from the top). */
export type Cell = { c: number; r: number };
/** A span of the grid: from column c, row r, w columns wide and h rows tall. */
export type CellRect = Cell & { w: number; h: number };
/** A rectangle in pixels, from the desk's top left corner. */
export type PxRect = { x: number; y: number; w: number; h: number };

/**
 * The grid: a column is at least `col` px from one to the next (the columns then stretch to fill the width), a row is
 * `row` px from one to the next, and two widgets side by side (or one above the other) are `gap` px apart. One row
 * tall, a widget is `row - gap` (36 px): its header, all a folded widget shows.
 */
export const GRID = { col: 96, row: 48, gap: 12 } as const;

/** The smallest a widget gets by default (its own minW / minH can say otherwise). */
export const DESK_MIN = { w: 3, h: 3 } as const;

/** The grid on a desk `width` px wide: its columns, and each column's and row's pitch (from one to the next). */
export type DeskMetrics = { cols: number; colPitch: number; rowPitch: number; gap: number };

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** the narrowest a column gets when a desk asks for a number of them (px, its gap included) */
export const MIN_COL = 64;

/**
 * How many columns fit a desk `width` px wide (at least one), stretched to fill it exactly (the last needs no gap).
 * `columns`: that many whatever the width, as long as each is at least `MIN_COL` wide (a page's own grid: its defaults
 * then fit any wide screen); narrower, as many as fit.
 */
export function deskMetrics(width: number, columns?: number, within?: number): DeskMetrics {
  const w = Number.isFinite(width) ? Math.max(0, width) : 0;
  // `within` (#733, a page's full width): the columns are as wide as `columns` of them over `within` px, and a wider desk
  // gets more of them (its cards keep their size, the room beyond is for more)
  if (columns !== undefined && columns >= 1 && within !== undefined && w > within && (within + GRID.gap) / Math.floor(columns) >= MIN_COL) {
    const pitch = (within + GRID.gap) / Math.floor(columns);
    return { cols: Math.max(1, Math.floor((w + GRID.gap) / pitch)), colPitch: pitch, rowPitch: GRID.row, gap: GRID.gap };
  }
  const fixed = columns !== undefined && columns >= 1 && (w + GRID.gap) / columns >= MIN_COL ? Math.floor(columns) : null;
  const cols = fixed ?? Math.max(1, Math.floor((w + GRID.gap) / (columns !== undefined ? MIN_COL : GRID.col)));
  return { cols, colPitch: (w + GRID.gap) / cols, rowPitch: GRID.row, gap: GRID.gap };
}

/** Where a span of cells is on the desk, in pixels (a gap short of its span on the right and at the bottom). */
export function cellsRect(a: CellRect, m: DeskMetrics): PxRect {
  return {
    x: Math.round(a.c * m.colPitch),
    y: a.r * m.rowPitch,
    w: Math.max(0, Math.round(a.w * m.colPitch - m.gap)),
    h: Math.max(0, a.h * m.rowPitch - m.gap),
  };
}

/** The desk's height, in pixels, for spans down to row `rows` (exclusive): 0 for none. */
export function rowsHeight(rows: number, m: DeskMetrics): number {
  return rows > 0 ? rows * m.rowPitch - m.gap : 0;
}

/** The first row under every span (0 for none). */
export function bottomRow(spans: readonly CellRect[]): number {
  return spans.reduce((max, s) => Math.max(max, s.r + s.h), 0);
}

/** Whether two spans share a cell. */
export function overlaps(a: CellRect, b: CellRect): boolean {
  return a.c < b.c + b.w && b.c < a.c + a.w && a.r < b.r + b.h && b.r < a.r + a.h;
}

/**
 * Where the widgets go on a grid `cols` wide (rows without end), in order: each where it wants to be (moved onto the
 * grid when it's off it, and no wider than it); one that would then cover a widget placed before it goes to the
 * nearest spot that doesn't (on a tie, the first in reading order), which there always is, at worst below everything.
 * Never one on another: the first ones win their spots.
 */
export function placeWidgets(wants: readonly { id: string; at: CellRect }[], cols: number): Record<string, CellRect> {
  const out: Record<string, CellRect> = {};
  const placed: CellRect[] = [];
  const n = Math.max(1, Math.floor(cols));
  for (const { id, at } of wants) {
    const w = clamp(Math.floor(at.w), 1, n);
    const h = Math.max(1, Math.floor(at.h));
    const want = { c: clamp(Math.floor(at.c), 0, n - w), r: Math.max(0, Math.floor(at.r)), w, h };
    let best: CellRect = want;
    if (placed.some((p) => overlaps(p, want))) {
      // (below every placed one there's always room: the search goes that far)
      const lastRow = Math.max(bottomRow(placed), want.r);
      let bestD = Infinity;
      for (let r = 0; r <= lastRow; r++)
        for (let c = 0; c + w <= n; c++) {
          const spot = { c, r, w, h };
          const d = (c - want.c) ** 2 + (r - want.r) ** 2;
          if (d < bestD && !placed.some((p) => overlaps(p, spot))) {
            bestD = d;
            best = spot;
          }
        }
    }
    out[id] = best;
    placed.push(best);
  }
  return out;
}

/**
 * A widget dragged to `rect` (px, from the desk's top left), snapped to the nearest cell: its size (`at`'s) kept, its
 * column within the grid, its row from 0 down.
 */
export function snapMove(rect: Pick<PxRect, "x" | "y">, at: CellRect, m: DeskMetrics): CellRect {
  const w = Math.min(at.w, m.cols);
  return { c: clamp(Math.round(rect.x / m.colPitch), 0, m.cols - w), r: Math.max(0, Math.round(rect.y / m.rowPitch)), w, h: at.h };
}

/**
 * A widget resized to `w` × `h` px from its corner (its top left, `at`'s, stays), snapped to whole cells: at least
 * `min` (no more than the grid's width allows), no wider than the room right of it.
 */
export function snapResize(at: CellRect, w: number, h: number, m: DeskMetrics, min: { w: number; h: number } = DESK_MIN): CellRect {
  const room = Math.max(1, m.cols - at.c);
  const minW = clamp(min.w, 1, room);
  const minH = Math.max(1, min.h);
  return {
    c: at.c,
    r: at.r,
    w: clamp(Math.round((w + m.gap) / m.colPitch), minW, room),
    h: Math.max(minH, Math.round((h + m.gap) / m.rowPitch)),
  };
}

/* ------------------------------ what's stored ------------------------------ */

/** A widget open, folded (its header only) or off the desk (put back from the toolbar's menu). */
export type WidgetMode = "open" | "collapsed" | "hidden";

/** A widget as remembered: absent `at` is its default spot, absent `mode` its default (open, or hidden by default). */
export type DeskWidgetSaved = { at?: CellRect; mode?: WidgetMode };

/** What a desk remembers on this browser (localStorage, under its storage key). */
export type DeskLayout = { widgets: Record<string, DeskWidgetSaved> };

export const EMPTY_LAYOUT: DeskLayout = { widgets: {} };

/** The largest span a stored widget may have (anything past it is a broken entry). */
const MAX_SPAN = 200;
const MAX_ROW = 10_000;

const isInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);

function parseAt(v: unknown): CellRect | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const { c, r, w, h } = v as Record<string, unknown>;
  if (!isInt(c) || !isInt(r) || !isInt(w) || !isInt(h)) return undefined;
  if (c < 0 || r < 0 || c > MAX_SPAN || r > MAX_ROW || w < 1 || h < 1 || w > MAX_SPAN || h > MAX_SPAN) return undefined;
  return { c, r, w, h };
}

/**
 * A stored layout (its JSON text, or the value already parsed), tolerantly: anything that isn't one (bad JSON, an old
 * shape, a broken entry) is left out, never thrown. `ids`: only these widgets (the others, gone from the desk, dropped).
 */
export function parseDeskLayout(raw: unknown, ids?: readonly string[]): DeskLayout {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return { widgets: {} };
    }
  }
  const src = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>).widgets : null;
  if (!src || typeof src !== "object" || Array.isArray(src)) return { widgets: {} };
  const known = ids ? new Set(ids) : null;
  const widgets: Record<string, DeskWidgetSaved> = {};
  for (const [id, v] of Object.entries(src as Record<string, unknown>)) {
    if (known && !known.has(id)) continue;
    if (!v || typeof v !== "object" || Array.isArray(v)) continue;
    const { at, mode } = v as Record<string, unknown>;
    const one: DeskWidgetSaved = {};
    const span = parseAt(at);
    if (span) one.at = span;
    if (mode === "open" || mode === "collapsed" || mode === "hidden") one.mode = mode;
    if (one.at || one.mode) widgets[id] = one;
  }
  return { widgets };
}
