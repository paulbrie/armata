/**
 * #945, what an agent's units are "thinking", for the people watching its battle: armata.game's annotations for
 * watchers (developer docs, "Annotations for watchers": `POST <address>/battles/<battle>/annotate`). A note above one
 * of our units or on the map, with an arrow to an enemy or a point; never an order, never seen by players or bots, only
 * by watchers (a debugging aid). Pure: the notes and the board that sends only what changed.
 */

/** A watcher's note: its own `id` (posting it again replaces it), its text, and exactly one place. */
export interface WatcherNote {
  id: string;
  text: string;
  /** one of our own units (its id in our view) */
  unit?: number;
  /** or a map point, in metres */
  at?: readonly [number, number];
  /** an arrow: to an enemy as our view identifies it, or to a point */
  to?: { unit: number } | { at: readonly [number, number] };
}

/** At most this many up at once (the docs' `cap`). */
export const ANNOTATIONS_MAX = 12;
/** A note's text is cut to this many characters. */
export const ANNOTATION_TEXT_MAX = 80;
/** A note's id, at most. */
export const ANNOTATION_ID_MAX = 64;

/** A note's text as the battle server keeps it: one line, at most `ANNOTATION_TEXT_MAX` characters. */
export const annotationText = (text: string): string => text.replace(/\s+/g, " ").trim().slice(0, ANNOTATION_TEXT_MAX);

/** What goes up and what comes down: a post's `set` and `clear`. */
export interface AnnotationChange {
  set: WatcherNote[];
  clear: string[];
}

/**
 * The notes up for watchers, as last sent: each call with the notes wanted now answers what to post (the new and the
 * changed ones, the ids no longer wanted), or null when nothing changed; `posted` once the server took it. Wanted notes beyond `ANNOTATIONS_MAX` are left
 * out (the first ones kept: callers put the telling ones first); an empty text is left out too.
 */
export class WatcherBoard {
  private readonly up = new Map<string, string>();

  next(wanted: readonly WatcherNote[]): AnnotationChange | null {
    const notes: WatcherNote[] = [];
    const ids = new Set<string>();
    for (const note of wanted) {
      if (notes.length >= ANNOTATIONS_MAX) break;
      const text = annotationText(note.text);
      if (!text || ids.has(note.id) || note.id.length > ANNOTATION_ID_MAX || (note.unit === undefined) === (note.at === undefined)) continue;
      ids.add(note.id);
      notes.push({ ...note, text });
    }
    const clear = [...this.up.keys()].filter((id) => !ids.has(id));
    const set = notes.filter((note) => this.up.get(note.id) !== JSON.stringify(note));
    if (!set.length && !clear.length) return null;
    return { set, clear };
  }

  /** A change the battle server took (`next`'s): now up. One refused or lost isn't: the next call asks for it again. */
  posted(change: AnnotationChange): void {
    for (const id of change.clear) this.up.delete(id);
    for (const note of change.set) this.up.set(note.id, JSON.stringify(note));
  }
}
