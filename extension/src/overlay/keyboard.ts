/**
 * Keeps the game from hearing what's typed in the panel. The game listens for hotkeys on the window; the
 * panel's events bubble out of its shadow root to there. A capture listener on the window, registered at
 * document_start (before any of the page's own), stops key events that come from the panel before the game's
 * listeners run. Stopping them that early also keeps them from the panel's own React handlers, so the
 * panel's few shortcuts (Enter sends, Escape folds) are handled here. Typing itself is unaffected: text
 * goes in by the input events, which aren't stopped.
 *
 * Pointer and wheel events are stopped at the host instead, on their way out (the panel's handlers have run).
 */

const KEY_EVENTS = ["keydown", "keyup", "keypress"] as const;
const POINTER_EVENTS = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "contextmenu", "wheel", "touchstart", "touchend"] as const;

export type KeyHandler = (event: KeyboardEvent) => void;

let handler: KeyHandler | null = null;
let host: HTMLElement | null = null;

/** Call once, as early as possible: the window listeners must come before the game's. */
export function guardKeyboard(): void {
  for (const type of KEY_EVENTS) {
    window.addEventListener(
      type,
      (event) => {
        if (!host || !event.composedPath().includes(host)) return;
        event.stopImmediatePropagation();
        if (type === "keydown") handler?.(event as KeyboardEvent);
      },
      { capture: true },
    );
  }
}

/** The panel's host element: events from inside it are the panel's. */
export function shieldHost(element: HTMLElement): void {
  host = element;
  for (const type of POINTER_EVENTS) element.addEventListener(type, (event) => event.stopPropagation());
}

export function onPanelKey(next: KeyHandler | null): void {
  handler = next;
}
