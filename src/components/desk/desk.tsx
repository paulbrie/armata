"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Menu } from "@base-ui/react/menu";
import { Check, ChevronDown, ChevronUp, GripVertical, Plus, RotateCcw, X } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import {
  bottomRow,
  cellsRect,
  deskMetrics,
  parseDeskLayout,
  rowsHeight,
  snapMove,
  snapResize,
  type CellRect,
  type DeskLayout,
  type PxRect,
} from "@/lib/desk/grid";
import { arrange, fitsGrid, foldWidget, minOf, modeOf, placeLead, showWidget, stackOrder, unfoldWidget, withMode, type DeskSpec } from "@/lib/desk/layout";

/**
 * An organisable desk of widgets (the admin home's, without its windows): each widget on a grid of cells, dragged by
 * its header and resized from its bottom-right corner (both snap to the cells on release, a ghost showing where it
 * lands; the others get out of its way), folded to its header (the widgets under it move up, and back down when it
 * unfolds), hidden and put back from the toolbar's menu. This
 * browser remembers the layout (localStorage, under `storageKey`). Below the md breakpoint, or when a widget is wider
 * than the grid, the widgets stack in one column in reading order of their default spots, still foldable and hideable.
 * The maths: lib/desk/grid.ts and layout.ts.
 */

export type DeskWidget = {
  id: string;
  title: string;
  /** shown before the title (and in the menu), e.g. a lucide icon element */
  icon?: ReactNode;
  /** its spot and size on the grid until it's moved (columns are ~96 px, rows 48 px) */
  defaultAt: CellRect;
  /** its least size, in cells (default 3 × 3) */
  minW?: number;
  minH?: number;
  /** off the desk until put on it from the menu */
  hiddenByDefault?: boolean;
  /** its own controls, in its header before fold and hide */
  actions?: ReactNode;
  /** the content edge to edge (no padding around it) */
  flush?: boolean;
  children: ReactNode;
};

export type DeskProps = {
  /** where this browser keeps the layout (localStorage key) */
  storageKey: string;
  widgets: readonly DeskWidget[];
  /** the grid's columns whatever the width (each at least `MIN_COL` px; narrower, as many as fit): default, ~96 px each */
  columns?: number;
  /**
   * #733: `columns` are laid over at most this many px; a wider desk gets more columns of the same size (its cards keep
   * their size: a page at full width has room beyond them, not bigger cards)
   */
  columnsWithin?: number;
  className?: string;
};

/* ------------------------------ the storage ------------------------------ */

// The layout's text, as a store React reads with useSyncExternalStore: the server and the first client render have
// none (the defaults), then this browser's. Blocked storage: kept in memory, for as long as the page.
const memory = new Map<string, string | null>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

function readStored(key: string): string | null {
  if (memory.has(key)) return memory.get(key) ?? null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string | null): void {
  memory.set(key, value);
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // storage blocked or full: the layout lasts as long as the page
  }
  notify();
}

function subscribeStored(fn: () => void): () => void {
  listeners.add(fn);
  // (another tab's change: read anew)
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || memory.has(e.key)) {
      if (e.key === null) memory.clear();
      else memory.delete(e.key);
    }
    fn();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", onStorage);
  };
}

function useStoredText(key: string): string | null {
  return useSyncExternalStore(
    subscribeStored,
    () => readStored(key),
    () => null,
  );
}

/** Whether the window is at least the md breakpoint (false on the server and the first client render). */
const MD_QUERY = "(min-width: 48rem)";
function subscribeWide(fn: () => void): () => void {
  const mq = window.matchMedia(MD_QUERY);
  mq.addEventListener("change", fn);
  return () => mq.removeEventListener("change", fn);
}
function useWide(): boolean {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(MD_QUERY).matches,
    () => false,
  );
}

/* -------------------------------- the desk -------------------------------- */

type Drag = { id: string; rect: PxRect; to: CellRect };

/** A press there isn't a drag: the header's controls. */
const NOT_A_GRIP = "button, a, input, select, textarea, label, [role=button], [role=menuitem], [data-desk-actions]";

export function Desk({ storageKey, widgets, columns, columnsWithin, className }: DeskProps) {
  const baseId = useId();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  const wide = useWide();
  const [drag, setDrag] = useState<Drag | null>(null);
  const [settling, setSettling] = useState(false);
  const settleTimer = useRef(0);
  const reveal = useRef<string | null>(null);

  const specs: DeskSpec[] = useMemo(
    () => widgets.map(({ id, defaultAt, minW, minH, hiddenByDefault }) => ({ id, defaultAt, minW, minH, hiddenByDefault })),
    [widgets],
  );
  const ids = useMemo(() => specs.map((s) => s.id), [specs]);
  const specById = useMemo(() => new Map(specs.map((s) => [s.id, s])), [specs]);
  const stored = useStoredText(storageKey);
  const layout = useMemo(() => parseDeskLayout(stored, ids), [stored, ids]);
  // (the DOM's order, whatever the layout: stacked, it's the order shown; on the grid, the tab order. A widget never
  // moves in the DOM, so switching layouts never remounts its content)
  const ordered = useMemo(() => stackOrder(widgets), [widgets]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => () => window.clearTimeout(settleTimer.current), []);

  const metrics = width === null ? null : deskMetrics(width, columns, columnsWithin);
  const grid = metrics !== null && wide && fitsGrid(specs, layout, metrics.cols) ? metrics : null;
  const cols = grid?.cols ?? null;

  // (while one is dragged, the others out of the way of where it would land)
  const placed = cols === null ? null : arrange(specs, layout, cols, drag ? { id: drag.id, at: drag.to } : undefined);

  const save = useCallback((next: DeskLayout) => writeStored(storageKey, JSON.stringify(next)), [storageKey]);
  const settle = () => {
    setSettling(true);
    window.clearTimeout(settleTimer.current);
    settleTimer.current = window.setTimeout(() => setSettling(false), 260);
  };

  // (folded, the widgets under it move up into its rows; unfolded, they move back down: #773)
  const fold = (id: string) => {
    if (cols !== null) settle();
    save(foldWidget(specs, layout, id, cols));
  };
  const unfold = (id: string) => {
    if (cols !== null) settle();
    save(unfoldWidget(specs, layout, id, cols));
  };
  const hide = (id: string) => save(withMode(layout, id, "hidden"));
  const show = (id: string) => {
    reveal.current = id;
    save(showWidget(specs, layout, id, cols));
  };
  const reset = () => {
    if (cols !== null) settle();
    writeStored(storageKey, null);
  };

  // A widget put back from the menu: brought into view.
  useEffect(() => {
    const id = reveal.current;
    if (!id) return;
    reveal.current = null;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(`${baseId}-${id}`)?.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
  }, [layout, baseId]);

  /**
   * Follows the pointer from a press on a header (move) or the corner (resize), short of 4 px a click; on release the
   * widget lands on the cells under the ghost, the others out of its way. A lost pointer (cancelled) puts it back.
   */
  function track(e: React.PointerEvent<HTMLElement>, id: string, step: (x: number, y: number) => Drag) {
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const x0 = e.clientX;
    const y0 = e.clientY;
    let last: Drag | null = null;
    let done = false;
    const move = (ev: PointerEvent) => {
      if (!last && Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) < 4) return;
      const b = box.current?.getBoundingClientRect();
      if (!b) return;
      last = step(ev.clientX - b.left, ev.clientY - b.top);
      setDrag(last);
    };
    const end = (ev: Event) => {
      if (done) return;
      done = true;
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      el.removeEventListener("lostpointercapture", end);
      if (!last) return;
      setDrag(null);
      settle();
      if (ev.type === "pointerup" && cols !== null) save(placeLead(specs, layout, cols, id, last.to));
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
    el.addEventListener("lostpointercapture", end);
  }

  function onGripDown(id: string, e: React.PointerEvent<HTMLElement>) {
    const at = placed?.[id];
    if (!grid || !at || e.button !== 0 || (e.target as Element).closest(NOT_A_GRIP)) return;
    const b = box.current?.getBoundingClientRect();
    if (!b) return;
    e.preventDefault();
    const start = cellsRect(at, grid);
    // (where on the widget it was grabbed)
    const gx = e.clientX - b.left - start.x;
    const gy = e.clientY - b.top - start.y;
    track(e, id, (x, y) => {
      const rect = { ...start, x: Math.min(Math.max(x - gx, 0), Math.max(0, b.width - start.w)), y: Math.max(0, y - gy) };
      return { id, rect, to: snapMove(rect, at, grid) };
    });
  }

  function onResizeDown(spec: DeskSpec, e: React.PointerEvent<HTMLElement>) {
    const at = placed?.[spec.id];
    if (!grid || !at || e.button !== 0) return;
    const b = box.current?.getBoundingClientRect();
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    const start = cellsRect(at, grid);
    const min = cellsRect({ c: 0, r: 0, w: Math.min(minOf(spec).w, grid.cols - at.c), h: minOf(spec).h }, grid);
    // (how far from the corner it was grabbed)
    const gx = start.x + start.w - (e.clientX - b.left);
    const gy = start.y + start.h - (e.clientY - b.top);
    track(e, spec.id, (x, y) => {
      const w = Math.min(Math.max(x + gx - start.x, min.w), Math.max(min.w, b.width - start.x));
      const h = Math.max(y + gy - start.y, min.h);
      return { id: spec.id, rect: { ...start, w, h }, to: snapResize(at, w, h, grid, minOf(spec)) };
    });
  }

  const shownCount = specs.filter((s) => modeOf(layout, s) !== "hidden").length;
  const hiddenCount = specs.length - shownCount;
  const ghost = grid && drag ? cellsRect(drag.to, grid) : null;
  const deskHeight = grid && placed ? Math.max(rowsHeight(bottomRow(Object.values(placed)), grid), drag ? drag.rect.y + drag.rect.h : 0) : undefined;

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Menu.Root>
          <Menu.Trigger render={<Button variant="outline" size="sm" />}>
            <Plus aria-hidden />
            Add widget
            {hiddenCount > 0 && <span className="rounded-md bg-muted px-1.5 text-xs text-muted-foreground tabular-nums">{hiddenCount}</span>}
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner sideOffset={6} align="end" className="z-50 outline-none">
              <Menu.Popup className="max-h-(--available-height) min-w-56 origin-(--transform-origin) overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none data-ending-style:opacity-0 data-starting-style:opacity-0 motion-safe:transition-opacity motion-safe:duration-100">
                <Menu.Group>
                  <Menu.GroupLabel className="px-2 py-1 text-xs font-medium text-muted-foreground">Widgets on the desk</Menu.GroupLabel>
                  {widgets.map((w) => {
                    const spec = specById.get(w.id);
                    const on = !!spec && modeOf(layout, spec) !== "hidden";
                    return (
                      <Menu.CheckboxItem
                        key={w.id}
                        checked={on}
                        closeOnClick={false}
                        onCheckedChange={(checked) => (checked ? show(w.id) : hide(w.id))}
                        className="flex cursor-default items-center gap-2 rounded-md py-1.5 pr-3 pl-2 text-sm outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
                      >
                        <span className="flex size-4 shrink-0 items-center justify-center">
                          <Menu.CheckboxItemIndicator>
                            <Check className="size-4" aria-hidden />
                          </Menu.CheckboxItemIndicator>
                        </span>
                        {w.icon && (
                          <span aria-hidden className="flex shrink-0 text-muted-foreground [&_svg]:size-4">
                            {w.icon}
                          </span>
                        )}
                        <span className="truncate">{w.title}</span>
                      </Menu.CheckboxItem>
                    );
                  })}
                </Menu.Group>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
        <Button variant="ghost" size="sm" onClick={reset} disabled={stored === null}>
          <RotateCcw aria-hidden />
          Reset layout
        </Button>
      </div>

      <div
        ref={box}
        className={cn(
          grid ? "relative" : "flex flex-col gap-3",
          // (on a large screen, nothing shows until it's measured: the grid, not the stack first)
          width === null && "md:invisible",
        )}
        style={grid ? { height: deskHeight } : undefined}
      >
        {ghost && (
          <div
            aria-hidden
            className="pointer-events-none absolute rounded-xl border-2 border-dashed border-primary/40 bg-primary/5"
            style={{ left: ghost.x, top: ghost.y, width: ghost.w, height: ghost.h }}
          />
        )}
        {ordered.map((w) => {
          const spec = specById.get(w.id);
          const mode = spec ? modeOf(layout, spec) : "hidden";
          if (!spec || mode === "hidden") return null;
          const dragged = drag?.id === w.id;
          const at = placed?.[w.id];
          const rect = grid && at ? (dragged && drag ? drag.rect : cellsRect(at, grid)) : null;
          return (
            <WidgetFrame
              key={w.id}
              domId={`${baseId}-${w.id}`}
              widget={w}
              folded={mode === "collapsed"}
              rect={rect}
              dragged={dragged}
              animate={!dragged && (drag !== null || settling)}
              onGripDown={(e) => onGripDown(w.id, e)}
              onResizeDown={(e) => onResizeDown(spec, e)}
              onFold={() => (mode === "collapsed" ? unfold(w.id) : fold(w.id))}
              onHide={() => hide(w.id)}
            />
          );
        })}
        {shownCount === 0 && (
          <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
            Every widget is hidden: put one back from Add widget.
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * One widget: its header (the grip on the grid; its title, its own actions, fold, hide) over its content, which
 * scrolls inside it when it's taller than its span. On the grid, `rect` places it; stacked (`rect` null), it's the
 * column's width and its content's height. Folded, the content stays mounted but hidden.
 */
function WidgetFrame({
  domId,
  widget,
  folded,
  rect,
  dragged,
  animate,
  onGripDown,
  onResizeDown,
  onFold,
  onHide,
}: {
  domId: string;
  widget: DeskWidget;
  folded: boolean;
  rect: PxRect | null;
  dragged: boolean;
  animate: boolean;
  onGripDown: (e: React.PointerEvent<HTMLElement>) => void;
  onResizeDown: (e: React.PointerEvent<HTMLElement>) => void;
  onFold: () => void;
  onHide: () => void;
}) {
  const onGrid = rect !== null;
  const titleId = `${domId}-title`;
  const bodyId = `${domId}-body`;
  return (
    <section
      id={domId}
      aria-labelledby={titleId}
      className={cn(
        "flex min-w-0 flex-col overflow-hidden rounded-xl bg-card text-sm text-card-foreground ring-1 ring-foreground/10",
        onGrid && "absolute",
        dragged && "z-20 shadow-lg ring-2 ring-primary/40",
        animate && "motion-safe:transition-[left,top,width,height] motion-safe:duration-200 motion-safe:ease-out",
      )}
      style={rect ? { left: rect.x, top: rect.y, width: rect.w, height: rect.h } : undefined}
    >
      <div
        onPointerDown={onGrid ? onGripDown : undefined}
        className={cn(
          "flex h-9 shrink-0 items-center gap-2 pr-1 pl-2 select-none",
          !folded && "border-b",
          onGrid && "cursor-grab touch-none",
          dragged && "cursor-grabbing",
        )}
      >
        {onGrid && <GripVertical aria-hidden className="size-3.5 shrink-0 text-muted-foreground/60" />}
        {widget.icon && (
          <span aria-hidden className="flex shrink-0 text-muted-foreground [&_svg]:size-4">
            {widget.icon}
          </span>
        )}
        <h2 id={titleId} className="min-w-0 flex-1 truncate text-sm font-medium">
          {widget.title}
        </h2>
        {widget.actions && (
          <div data-desk-actions className="flex shrink-0 items-center gap-1">
            {widget.actions}
          </div>
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={folded ? `Unfold ${widget.title}` : `Fold ${widget.title}`}
          title={folded ? "Unfold" : "Fold"}
          aria-expanded={!folded}
          aria-controls={bodyId}
          onClick={onFold}
        >
          {folded ? <ChevronDown aria-hidden /> : <ChevronUp aria-hidden />}
        </Button>
        <Button variant="ghost" size="icon-xs" aria-label={`Hide ${widget.title}`} title="Hide (Add widget puts it back)" onClick={onHide}>
          <X aria-hidden />
        </Button>
      </div>
      <div id={bodyId} hidden={folded} className={cn(onGrid && "min-h-0 flex-1 overflow-auto", !widget.flush && "p-3")}>
        {widget.children}
      </div>
      {onGrid && !folded && (
        <span
          aria-hidden
          onPointerDown={onResizeDown}
          className="absolute right-0 bottom-0 z-10 flex size-4 cursor-se-resize touch-none items-end justify-end p-0.5 text-muted-foreground/50 hover:text-muted-foreground"
        >
          <svg viewBox="0 0 8 8" className="size-2.5" fill="currentColor">
            <circle cx="7" cy="7" r="1" />
            <circle cx="3.5" cy="7" r="1" />
            <circle cx="7" cy="3.5" r="1" />
          </svg>
        </span>
      )}
    </section>
  );
}
