import { $lite } from "@/store/subjects";
import { handleLiteLayout, handleLitePanel } from "@/store/handlers/lite";
import type { LitePanelId, LitePanelPlace, LiteState } from "@/store/types";

/**
 * #469, the /lite page's layout on a large screen: each card docked in the columns, or floating, a window the person
 * drags by its title bar and resizes by its corner; the one touched last on top. This browser keeps it
 * (localStorage, `armata_lite_layout`); a phone shows every card docked whatever it says.
 */

export const LITE_PANELS: readonly LitePanelId[] = ["battle", "training", "network", "orders", "saved", "progress", "rewards", "settings", "units", "bridge"];
export const LITE_LAYOUT_KEY = "armata_lite_layout";
/** a floating card's least size, and how much of its title bar stays in the window */
export const PANEL_MIN_W = 320;
export const PANEL_MIN_H = 160;
const KEEP_VISIBLE = 96;

type LayoutStorage = Pick<Storage, "getItem" | "setItem">;

export interface LiteLayoutDeps {
  storage: () => LayoutStorage | null;
  /** the window's size */
  viewport: () => { width: number; height: number };
}

const browserDeps: LiteLayoutDeps = {
  storage: () => {
    try {
      return typeof localStorage === "undefined" ? null : localStorage;
    } catch {
      return null;
    }
  },
  viewport: () => (typeof window === "undefined" ? { width: 1920, height: 1080 } : { width: window.innerWidth, height: window.innerHeight }),
};

let deps: LiteLayoutDeps = browserDeps;
/** Tests: fake storage and window (null: the browser's). */
export function setLiteLayoutDeps(next: Partial<LiteLayoutDeps> | null): void {
  deps = next ? { ...browserDeps, ...next } : browserDeps;
}

const finite = (value: unknown, fallback: number) => (typeof value === "number" && Number.isFinite(value) ? Math.round(value) : fallback);

/** Within the window: at least its title bar's start reachable, never above the top. */
function clamp(place: LitePanelPlace): LitePanelPlace {
  const { width, height } = deps.viewport();
  const w = Math.max(PANEL_MIN_W, Math.min(place.w, width));
  const h = Math.max(PANEL_MIN_H, place.h);
  return {
    ...place,
    w: Math.round(w),
    h: Math.round(h),
    x: Math.round(Math.min(Math.max(place.x, KEEP_VISIBLE - w), width - KEEP_VISIBLE)),
    y: Math.round(Math.min(Math.max(place.y, 0), Math.max(0, height - 40))),
  };
}

function save() {
  try {
    deps.storage()?.setItem(LITE_LAYOUT_KEY, JSON.stringify($lite.getValue().layout));
  } catch {
    // storage blocked: the layout lasts as long as the page
  }
}

const topZ = (layout: LiteState["layout"]) => Math.max(0, ...Object.values(layout).map((place) => place?.z ?? 0));

/** Reads where this browser left the cards (a broken or old entry: that card docked). */
export function readLiteLayout(): void {
  let saved: unknown = null;
  try {
    saved = JSON.parse(deps.storage()?.getItem(LITE_LAYOUT_KEY) ?? "null");
  } catch {
    saved = null;
  }
  const layout: LiteState["layout"] = {};
  if (saved && typeof saved === "object") {
    for (const id of LITE_PANELS) {
      const entry = (saved as Record<string, unknown>)[id];
      if (!entry || typeof entry !== "object") continue;
      const { x, y, w, h, z } = entry as Record<string, unknown>;
      layout[id] = clamp({ floating: true, x: finite(x, 80), y: finite(y, 80), w: finite(w, 480), h: finite(h, 360), z: finite(z, 1) });
    }
  }
  handleLiteLayout(layout);
}

/** A docked card floats, where it stood (`rect`: its place on the screen now; half the window wide at most), on top. */
export function floatLitePanel(id: LitePanelId, rect: { x: number; y: number; width: number; height: number }): void {
  const layout = $lite.getValue().layout;
  const w = Math.min(rect.width, deps.viewport().width / 2);
  handleLitePanel(id, clamp({ floating: true, x: rect.x, y: rect.y, w, h: rect.height, z: topZ(layout) + 1 }));
  save();
}

/** A floating card goes back to its column. */
export function dockLitePanel(id: LitePanelId): void {
  handleLitePanel(id, null);
  save();
}

/** Every card back in the columns. */
export function dockAllLitePanels(): void {
  handleLiteLayout({});
  save();
}

/** A floating card dragged to (x, y); `done`: the drag ended (kept then, not at every move). */
export function moveLitePanel(id: LitePanelId, x: number, y: number, done = false): void {
  const place = $lite.getValue().layout[id];
  if (!place) return;
  handleLitePanel(id, clamp({ ...place, x, y }));
  if (done) save();
}

/** A floating card resized (by its corner). */
export function resizeLitePanel(id: LitePanelId, w: number, h: number): void {
  const place = $lite.getValue().layout[id];
  if (!place || (Math.round(w) === place.w && Math.round(h) === place.h)) return;
  handleLitePanel(id, clamp({ ...place, w: Math.round(w), h: Math.round(h) }));
  save();
}

/** The card touched comes on top of the other floating ones. */
export function raiseLitePanel(id: LitePanelId): void {
  const layout = $lite.getValue().layout;
  const place = layout[id];
  if (!place || place.z === topZ(layout)) return;
  handleLitePanel(id, { ...place, z: topZ(layout) + 1 });
  save();
}
