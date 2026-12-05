import { ConflictError, NotFoundError, TimeoutError } from "@/lib/errors";
import type { BridgeCommand, BridgeEvent, CommandAnswer, DeliveredCommand, PageCommand, PageEvent } from "@/schemas/entities/lab-bridge";

/**
 * The lab's bridge, live (#415): per pairing, the commands on their way to its tab (which long-polls for them),
 * the agent's requests waiting for the tab's answers, and what the tab said (events, which the agent long-polls).
 * In memory, in this process: a restart loses what was under way (the agent asks again; the pairing itself is in
 * the database). No I/O; the routes and labBridgeService use the one instance, `bridgeHub`.
 */

/** The longest a tab's or an agent's look waits for something. */
export const MAX_WAIT_MS = 25_000;
/** How long the agent waits for the tab's answer. */
export const ANSWER_MS = 30_000;
/** A tab that looked within this long is listening (it looks again as soon as a look ends). */
export const LISTENING_MS = 35_000;
/** Events kept per pairing; commands queued at most. */
export const MAX_EVENTS = 200;
export const MAX_QUEUE = 50;

interface Pending {
  resolve: (data: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface Line {
  queue: DeliveredCommand[];
  pending: Map<number, Pending>;
  /** wakes the tab's open look, if any */
  wakePage: (() => void) | null;
  looking: number;
  lastPageAt: number | null;
  events: BridgeEvent[];
  seq: number;
  wakeAgents: Set<() => void>;
  /** the tab (page load) the pairing is with: the last one to look (#416) */
  tab: string | null;
  /** tabs another one took over from: their looks are refused, so they stop rather than fight */
  retired: Set<string>;
}

/** A look from a tab another one took the pairing over from (or from a tab running older code). */
export const TAKEN_OVER = "Another tab took this pairing over: the bridge works there now";
const OLDER_CODE = "(older code)";

/** Waits up to `ms` for `arm` to be called back (or the signal to abort). */
function waitFor(ms: number, signal: AbortSignal | undefined, arm: (wake: () => void) => () => void): Promise<void> {
  return new Promise<void>((resolve) => {
    let disarm = () => {};
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      disarm();
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
    disarm = arm(done);
    if (signal?.aborted) done();
  });
}

export class BridgeHub {
  private readonly lines = new Map<string, Line>();
  private nextId = 1;

  constructor(private readonly now: () => number = Date.now) {}

  private line(bridgeId: string): Line {
    let line = this.lines.get(bridgeId);
    if (!line) {
      line = {
        queue: [],
        pending: new Map(),
        wakePage: null,
        looking: 0,
        lastPageAt: null,
        events: [],
        seq: 0,
        wakeAgents: new Set(),
        tab: null,
        retired: new Set(),
      };
      this.lines.set(bridgeId, line);
    }
    // a hub kept on globalThis across a dev server's reload may hold lines from before a field was added
    line.tab ??= null;
    line.retired ??= new Set();
    return line;
  }

  private deliver(line: Line, command: BridgeCommand, notice: string | null): DeliveredCommand {
    if (line.queue.length >= MAX_QUEUE) throw new ConflictError("The tab has too many commands waiting: let it catch up");
    const delivered: DeliveredCommand = { id: this.nextId++, command, notice, at: new Date(this.now()).toISOString() };
    line.queue.push(delivered);
    line.wakePage?.();
    return delivered;
  }

  /** The tab is listening: looking for commands now, or did lately. */
  listening(bridgeId: string): boolean {
    const line = this.lines.get(bridgeId);
    if (!line) return false;
    return line.looking > 0 || (line.lastPageAt !== null && this.now() - line.lastPageAt < LISTENING_MS);
  }

  lastPageAt(bridgeId: string): number | null {
    return this.lines.get(bridgeId)?.lastPageAt ?? null;
  }

  /** The agent's command for the tab: resolves with its answer's data, or fails with its error (or no answer). */
  ask(bridgeId: string, command: PageCommand, timeoutMs = ANSWER_MS): Promise<unknown> {
    if (!this.listening(bridgeId)) return Promise.reject(new ConflictError("The tab isn't listening: is /lab open on its computer, with the bridge on?"));
    const line = this.line(bridgeId);
    const { id } = this.deliver(line, command, null);
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        line.pending.delete(id);
        reject(new TimeoutError(`The tab didn't answer "${command.type}" within ${Math.round(timeoutMs / 1000)} s`));
      }, timeoutMs);
      line.pending.set(id, { resolve, reject, timer });
    });
  }

  /** A command the server answered itself: a line in the tab's log. */
  notify(bridgeId: string, command: BridgeCommand, notice: string): void {
    const line = this.line(bridgeId);
    if (line.queue.length < MAX_QUEUE) this.deliver(line, command, notice);
  }

  /**
   * The tab's look: the commands queued, waiting up to `waitMs` for one (or `wake`). `tab`: the page load looking.
   * One tab has the pairing: a new tab takes it over (the old one's open look ends, its next is refused), so two
   * tabs on one pairing (a link opened in a new tab copies sessionStorage) don't end each other's looks forever.
   */
  async take(bridgeId: string, waitMs: number, signal?: AbortSignal, tab: string | null = null): Promise<DeliveredCommand[]> {
    const line = this.line(bridgeId);
    const looker = tab ?? OLDER_CODE;
    // refused: a tab taken over from, or a tab of older code (no id) once a tab with one has the pairing
    if (line.retired.has(looker) || (tab === null && line.tab !== null && line.tab !== OLDER_CODE)) throw new ConflictError(TAKEN_OVER);
    if (line.tab !== looker) {
      if (line.tab) line.retired.add(line.tab);
      line.tab = looker;
      line.wakePage?.();
    }
    line.lastPageAt = this.now();
    if (line.queue.length === 0 && waitMs > 0) {
      line.looking += 1;
      try {
        await waitFor(Math.min(waitMs, MAX_WAIT_MS), signal, (wake) => {
          const previous = line.wakePage;
          // a second look from the same tab (a reload's) ends the first
          previous?.();
          line.wakePage = wake;
          return () => {
            if (line.wakePage === wake) line.wakePage = null;
          };
        });
      } finally {
        line.looking -= 1;
        line.lastPageAt = this.now();
      }
    }
    return line.queue.splice(0);
  }

  /** Ends the tab's look now (the pairing changed: claimed, or closed). */
  wake(bridgeId: string): void {
    this.lines.get(bridgeId)?.wakePage?.();
  }

  /** The tab's answer to a command; false when nobody waits for it any more. */
  answer(bridgeId: string, answer: CommandAnswer): boolean {
    const line = this.lines.get(bridgeId);
    const pending = line?.pending.get(answer.id);
    if (!line || !pending) return false;
    line.pending.delete(answer.id);
    clearTimeout(pending.timer);
    if (answer.ok) pending.resolve(answer.data);
    else pending.reject(new ConflictError(answer.error));
    return true;
  }

  /** Something the tab tells the agent. */
  addEvent(bridgeId: string, event: PageEvent): BridgeEvent {
    const line = this.line(bridgeId);
    const kept: BridgeEvent = { ...event, seq: ++line.seq, at: new Date(this.now()).toISOString() };
    line.events.push(kept);
    if (line.events.length > MAX_EVENTS) line.events.splice(0, line.events.length - MAX_EVENTS);
    for (const wake of [...line.wakeAgents]) wake();
    return kept;
  }

  /** The events after `after`, waiting up to `waitMs` for one. */
  async events(bridgeId: string, after: number, waitMs: number, signal?: AbortSignal): Promise<{ events: BridgeEvent[]; last: number }> {
    const line = this.line(bridgeId);
    const since = () => line.events.filter((event) => event.seq > after);
    if (since().length === 0 && waitMs > 0) {
      await waitFor(Math.min(waitMs, MAX_WAIT_MS), signal, (wake) => {
        line.wakeAgents.add(wake);
        return () => line.wakeAgents.delete(wake);
      });
    }
    return { events: since(), last: line.seq };
  }

  /** The pairing ended: what waits on it fails or ends, and it is forgotten. */
  close(bridgeId: string): void {
    const line = this.lines.get(bridgeId);
    if (!line) return;
    this.lines.delete(bridgeId);
    for (const pending of line.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new NotFoundError("The pairing was ended"));
    }
    line.wakePage?.();
    for (const wake of line.wakeAgents) wake();
  }
}

const holder = globalThis as typeof globalThis & { __armataBridgeHub?: BridgeHub };
// a dev server's reload re-runs this module: the hub kept on globalThis (its pairings) takes this code's methods
if (holder.__armataBridgeHub && Object.getPrototypeOf(holder.__armataBridgeHub) !== BridgeHub.prototype) {
  Object.setPrototypeOf(holder.__armataBridgeHub, BridgeHub.prototype);
}
/** The process's one hub (kept on globalThis: the dev server reloads modules). */
export const bridgeHub: BridgeHub = (holder.__armataBridgeHub ??= new BridgeHub());
