/**
 * The desk's widgets as a whole (components/desk/desk.tsx): what each is now (open, folded, hidden), where the ones
 * that show go, and the layout to remember after a move, a resize, a widget put back or unfolded. Pure, on grid.ts.
 */

import { DESK_MIN, overlaps, type CellRect, type DeskLayout, type WidgetMode, placeWidgets } from "./grid";

/** What the desk knows of a widget, beside its content. */
export type DeskSpec = {
  id: string;
  /** its spot until it's moved */
  defaultAt: CellRect;
  minW?: number;
  minH?: number;
  /** off the desk until put on it from the menu */
  hiddenByDefault?: boolean;
};

/** A widget's mode: as remembered, else its default (hidden by default, or open). */
export function modeOf(layout: DeskLayout, spec: DeskSpec): WidgetMode {
  return layout.widgets[spec.id]?.mode ?? (spec.hiddenByDefault ? "hidden" : "open");
}

/** A widget's least size. */
export function minOf(spec: DeskSpec): { w: number; h: number } {
  return { w: Math.max(1, spec.minW ?? DESK_MIN.w), h: Math.max(1, spec.minH ?? DESK_MIN.h) };
}

/** Where a widget wants to be, unfolded: where it was put, else its default; never under its least size. */
export function fullAt(layout: DeskLayout, spec: DeskSpec): CellRect {
  const at = layout.widgets[spec.id]?.at ?? spec.defaultAt;
  const min = minOf(spec);
  return { c: Math.max(0, at.c), r: Math.max(0, at.r), w: Math.max(at.w, min.w), h: Math.max(at.h, min.h) };
}

/** The span a widget takes as it is now: folded, its header's row only. */
export function shownAt(layout: DeskLayout, spec: DeskSpec): CellRect {
  const at = fullAt(layout, spec);
  return modeOf(layout, spec) === "collapsed" ? { ...at, h: 1 } : at;
}

/** The widgets in reading order of their default spots (top to bottom, then left to right; a tie, as given). */
export function stackOrder<T extends Pick<DeskSpec, "defaultAt">>(specs: readonly T[]): T[] {
  return specs
    .map((spec, i) => ({ spec, i }))
    .sort((a, b) => a.spec.defaultAt.r - b.spec.defaultAt.r || a.spec.defaultAt.c - b.spec.defaultAt.c || a.i - b.i)
    .map((x) => x.spec);
}

/**
 * Where the widgets that show go on a grid `cols` wide: `lead` first, where it's put (the one just moved, resized or
 * unfolded wins its spot), then the others in reading order of where they want to be, each where it wants or the
 * nearest free spot (placeWidgets). `lead` is taken as given (folded, one row).
 */
export function arrange(
  specs: readonly DeskSpec[],
  layout: DeskLayout,
  cols: number,
  lead?: { id: string; at: CellRect },
): Record<string, CellRect> {
  const rest = specs
    .map((spec, i) => ({ spec, i }))
    .filter(({ spec }) => spec.id !== lead?.id && modeOf(layout, spec) !== "hidden")
    .map(({ spec, i }) => ({ id: spec.id, at: shownAt(layout, spec), i }))
    .sort((a, b) => a.at.r - b.at.r || a.at.c - b.at.c || a.i - b.i);
  const leading = lead && specs.some((s) => s.id === lead.id) ? [lead] : [];
  return placeWidgets([...leading, ...rest], cols);
}

/**
 * The layout that remembers `placed` (arrange's): each placed widget's spot, at its full height when it's folded (it
 * unfolds to that), its mode kept.
 */
export function withArrangement(specs: readonly DeskSpec[], layout: DeskLayout, placed: Record<string, CellRect>): DeskLayout {
  const widgets = { ...layout.widgets };
  for (const spec of specs) {
    const at = placed[spec.id];
    if (!at) continue;
    const folded = modeOf(layout, spec) === "collapsed";
    widgets[spec.id] = { ...widgets[spec.id], at: folded ? { ...at, h: fullAt(layout, spec).h } : at };
  }
  return { widgets };
}

/** The layout after `id` is put at `at` (moved or resized), the others out of its way. */
export function placeLead(specs: readonly DeskSpec[], layout: DeskLayout, cols: number, id: string, at: CellRect): DeskLayout {
  return withArrangement(specs, layout, arrange(specs, layout, cols, { id, at }));
}

/** The layout with `id` in `mode`, nothing moved. */
export function withMode(layout: DeskLayout, id: string, mode: WidgetMode): DeskLayout {
  return { widgets: { ...layout.widgets, [id]: { ...layout.widgets[id], mode } } };
}

/**
 * The layout after `id` shows again, open: on a grid (`cols`), it goes where it was (or its default spot) when that's
 * free, else the nearest free spot; the others stay where they are. Stacked (`cols` null), only its mode changes.
 */
export function showWidget(specs: readonly DeskSpec[], layout: DeskLayout, id: string, cols: number | null): DeskLayout {
  const spec = specs.find((s) => s.id === id);
  if (!spec) return layout;
  const opened = withMode(layout, id, "open");
  if (cols === null) return opened;
  const others = arrange(specs, layout, cols);
  delete others[id];
  const wants = [...Object.entries(others).map(([oid, at]) => ({ id: oid, at })), { id, at: fullAt(layout, spec) }];
  return withArrangement(specs, opened, placeWidgets(wants, cols));
}

/** Whether two spans share a column. */
const sideBySide = (a: CellRect, b: CellRect) => a.c < b.c + b.w && b.c < a.c + a.w;

/**
 * The layout after `id` folds (#773): on a grid (`cols`), the widgets under it move up into the rows it no longer
 * takes, and so do those under them in turn, each as far as it can without covering another, never more than the
 * rows freed; the rest stay where they are. Stacked (`cols` null), only its mode changes (the page closes up by itself).
 */
export function foldWidget(specs: readonly DeskSpec[], layout: DeskLayout, id: string, cols: number | null): DeskLayout {
  const spec = specs.find((s) => s.id === id);
  if (!spec) return layout;
  const folded = withMode(layout, id, "collapsed");
  if (cols === null || modeOf(layout, spec) !== "open") return folded;
  const placed = arrange(specs, layout, cols);
  const at = placed[id];
  if (!at) return folded;
  const freed = at.h - 1;
  const spans: Record<string, CellRect> = { ...placed, [id]: { ...at, h: 1 } };
  // (the spans the rows came free under: the folded one's, then each widget's that moved, as it was)
  const above: CellRect[] = [at];
  const others = Object.keys(placed)
    .filter((other) => other !== id)
    .sort((a, b) => placed[a]!.r - placed[b]!.r || placed[a]!.c - placed[b]!.c);
  for (const other of others) {
    const was = placed[other]!;
    if (freed <= 0 || !above.some((span) => sideBySide(span, was) && was.r >= span.r + span.h)) continue;
    const free = (r: number) => Object.entries(spans).every(([key, span]) => key === other || !overlaps(span, { ...was, r }));
    let r = Math.max(0, was.r - freed);
    while (r < was.r && !free(r)) r += 1;
    spans[other] = { ...was, r };
    above.push(was);
  }
  return withArrangement(specs, folded, spans);
}

/**
 * The layout after `id` unfolds: on a grid (`cols`), at its full height where it is, and the widgets it would now
 * cover pushed down just enough (those under them in turn), the others where they are, so folding and unfolding again
 * puts them back (#773); stacked (`cols` null), only its mode changes.
 */
export function unfoldWidget(specs: readonly DeskSpec[], layout: DeskLayout, id: string, cols: number | null): DeskLayout {
  const spec = specs.find((s) => s.id === id);
  if (!spec) return layout;
  const opened = withMode(layout, id, "open");
  if (cols === null) return opened;
  const placed = arrange(specs, layout, cols);
  const here = placed[id];
  const at = here ? { ...here, h: fullAt(layout, spec).h } : fullAt(layout, spec);
  const spans: Record<string, CellRect> = { [id]: at };
  const others = Object.keys(placed)
    .filter((other) => other !== id)
    .sort((a, b) => placed[a]!.r - placed[b]!.r || placed[a]!.c - placed[b]!.c);
  for (const other of others) {
    const was = placed[other]!;
    let r = was.r;
    while (Object.values(spans).some((span) => overlaps(span, { ...was, r }))) r += 1;
    spans[other] = { ...was, r };
  }
  return withArrangement(specs, opened, spans);
}

/** Whether the widgets that show fit a grid `cols` wide: none wider than it (else the desk stacks them). */
export function fitsGrid(specs: readonly DeskSpec[], layout: DeskLayout, cols: number): boolean {
  return specs.every((spec) => modeOf(layout, spec) === "hidden" || fullAt(layout, spec).w <= cols);
}
