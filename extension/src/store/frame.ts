/**
 * #918: where the panel is, once moved or resized: its top-left corner and size, in the page's CSS pixels. Without
 * one it sits in its corner (`side`, at the bottom) at its own size. Pure: the panel's gestures and the stored prefs
 * both go through `fitFrame`, so it never ends off screen, whatever the window became since.
 */

export interface PanelFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Viewport {
  width: number;
  height: number;
}

export const MIN_WIDTH = 300;
export const MIN_HEIGHT = 220;
/** kept free around it, as in its corner */
export const MARGIN = 8;

const clamp = (value: number, min: number, max: number) => Math.round(Math.max(min, Math.min(value, Math.max(min, max))));

/** The frame as it fits the window: no smaller than the minimum (unless the window is), inside the margins. */
export function fitFrame(frame: PanelFrame, viewport: Viewport): PanelFrame {
  const width = clamp(frame.width, Math.min(MIN_WIDTH, viewport.width - 2 * MARGIN), viewport.width - 2 * MARGIN);
  const height = clamp(frame.height, Math.min(MIN_HEIGHT, viewport.height - 2 * MARGIN), viewport.height - 2 * MARGIN);
  return {
    x: clamp(frame.x, MARGIN, viewport.width - MARGIN - width),
    y: clamp(frame.y, MARGIN, viewport.height - MARGIN - height),
    width,
    height,
  };
}

/** Dragged by (dx, dy): the same size, moved. */
export function movedFrame(start: PanelFrame, dx: number, dy: number, viewport: Viewport): PanelFrame {
  return fitFrame({ ...start, x: start.x + dx, y: start.y + dy }, viewport);
}

/** Its bottom-right corner dragged by (dx, dy): the top-left stays. */
export function resizedFrame(start: PanelFrame, dx: number, dy: number, viewport: Viewport): PanelFrame {
  const width = clamp(start.width + dx, MIN_WIDTH, viewport.width - MARGIN - start.x);
  const height = clamp(start.height + dy, MIN_HEIGHT, viewport.height - MARGIN - start.y);
  return fitFrame({ ...start, width, height }, viewport);
}

/** A stored frame, if it is one (prefs from an older version, or edited, are dropped). */
export function readFrame(value: unknown): PanelFrame | null {
  if (!value || typeof value !== "object") return null;
  const { x, y, width, height } = value as Record<string, unknown>;
  const numbers = [x, y, width, height];
  if (!numbers.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  if ((width as number) <= 0 || (height as number) <= 0) return null;
  return { x: x as number, y: y as number, width: width as number, height: height as number };
}
