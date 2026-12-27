import { observeBuild } from "./observedBuild";
import { z } from "zod";
import { ActReplySchema, RoomViewSchema, TicketSchema } from "@/schemas/armata/lobby";
import { postJson } from "@/lib/armata/lobby";
import { readRecords, recordJson, type Fetcher } from "@/lib/armata/stream";

/**
 * Hosting a room by program (developer docs, "Hosting a room", the reference client's `host` mode): a room
 * with an AI seated on Red by its credential and, fighting for Blue, the built-in AI or a second AI (an agent
 * duel), started once the AIs are ready. The host readies its own seat and fields no army, so it watches, and
 * stays until the battle is over: a battle every person has left ends. For trying an agent without a person at
 * the game, and for duels between two agents; people host from the game's own page.
 */

export const newCredential = () => crypto.randomUUID().replaceAll("-", "");

/** The longest a hosted battle is watched before the host leaves anyway (which ends it). */
export const HOSTED_BATTLE_MAX_MS = 75 * 60_000;
/** A room stream that drops is reopened; this many times in a row without a state record, and the room is gone. */
const MAX_REOPENS = 5;

const SeatSchema = z.looseObject({ id: z.string(), side: z.string(), occupant: z.looseObject({ kind: z.string() }) });
/**
 * #945: the host's own ticket, a seat's or a watcher's: a watcher's has no `player` (it plays no side). A room view whose
 * ticket wanted one was refused, so an arena's host never saw its battle start, and gave up while it was being played
 */
const HostTicketSchema = TicketSchema.extend({ player: z.string().optional() });
export type HostTicket = z.output<typeof HostTicketSchema>;
const HostViewSchema = RoomViewSchema.extend({
  seats: z.array(SeatSchema).default([]),
  phase: z.looseObject({ kind: z.string(), ticket: HostTicketSchema.optional() }),
});
type HostView = z.output<typeof HostViewSchema>;

/** Why `ended()` returned: the room left its battle, its stream ended, the time ran out, or the caller's signal. */
export type RoomEnd = "over" | "closed" | "timeout" | "stopped";

export interface HostedRoom {
  code: string;
  ticket: HostTicket;
  /**
   * Resolves once the battle is over: the room's phase leaves "battle" ("over"), the room's stream ends for good
   * ("closed"), `maxMs` passes ("timeout", HOSTED_BATTLE_MAX_MS by default) or `signal` aborts ("stopped"). The host
   * is still in the room: `leave()` after.
   */
  ended(options?: { maxMs?: number; signal?: AbortSignal }): Promise<RoomEnd>;
  /** leaves the room (a battle every person has left ends) */
  leave(): Promise<void>;
  /** #945: an arena's result as the room last showed it (`arena.summary`: a row per bot seat), null before or without one */
  summary(): unknown;
}

/** #945: the phases of a room in its battle: a seat's ("battle") or a watcher's ("watch"), or still starting */
const IN_BATTLE = new Set(["starting", "battle", "watch"]);

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });

const openSeat = (state: HostView, side: string) =>
  state.seats.find((seat) => seat.side === side && (seat.occupant.kind === "open" || seat.occupant.kind === "ai"));

export async function hostRoom(options: {
  lobby: string;
  /** the AI to seat on Red */
  bot: string;
  ai?: string;
  callsign: string;
  /** a second AI to seat on Blue (an agent duel); the built-in AI fights for Blue without one */
  blue?: { ai?: string; bot: string; callsign: string };
  /** the host's own credential (a fresh one by default) */
  host?: string;
  settings?: Record<string, unknown>;
  /** gives up (and leaves the room) when the battle hasn't started this long after the room was made */
  startWithinMs?: number;
  /** told the room's code as soon as it is made */
  onRoom?: (code: string) => void | Promise<void>;
  /**
   * #945, an arena: a public room the host watches (developer docs, "In an arena"): it gives up its seat, both AIs take
   * the two sides, anyone may watch it on armata.game, and its clock runs at `speed` (1, or 2 to 8) once started
   */
  arena?: { speed: number };
  /** wait before reopening the room's stream after a drop */
  retryDelayMs?: number;
  log?: (line: string) => void;
  fetcher?: Fetcher;
  signal?: AbortSignal;
}): Promise<HostedRoom> {
  const fetcher = options.fetcher ?? fetch;
  const log = options.log ?? (() => {});
  const host = options.host ?? newCredential();
  const lobby = options.lobby;
  const retryDelayMs = options.retryDelayMs ?? 1000;

  const build = await (await fetcher(`${lobby}/build`, { headers: { "X-Player": host } })).json();
  observeBuild(build);
  // #945: `/session` since armata.game's 2026-12-13 build (`/hello` before)
  await postJson(`${lobby}/session`, host, { build, callsign: "HOST" }, fetcher);
  const created = z.object({ code: z.string() }).safeParse(await postJson(`${lobby}/rooms`, host, { visibility: options.arena ? "public" : "private" }, fetcher));
  if (!created.success) throw new Error("the lobby did not make a room");
  const { code } = created.data;
  log(`made room ${code}`);
  const room = `${lobby}/rooms/${encodeURIComponent(code)}`;

  const act = async (action: object) => {
    const reply = ActReplySchema.parse(await postJson(`${room}/act`, host, action, fetcher));
    // (#945: an add_bot's credential never in the message: it is kept with the duel and shown to its debuggers)
    if (!reply.ok) throw new Error(`${JSON.stringify({ ...action, ...("bot" in action ? { bot: "…" } : {}) })} was refused: ${reply.refused ?? "?"}`);
  };

  // the host's view of the room, kept open for as long as it stays (reopened after a drop: the battle may be long)
  const done = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, done.signal]) : done.signal;
  let view: HostView | null = null;
  let closed = false;
  let waiters: (() => void)[] = [];
  const notify = () => {
    const woken = waiters;
    waiters = [];
    for (const wake of woken) wake();
  };
  const nextChange = () => new Promise<void>((resolve) => waiters.push(resolve));
  const unread = new Set<string>();
  const watching = (async () => {
    let failures = 0;
    try {
      while (!signal.aborted) {
        try {
          // #945: joined as a fighter, the host's own seat (a stream without `?as=` is refused `invalid`)
          for await (const record of readRecords(`${room}?as=fighter`, host, { signal, fetcher })) {
            if (record.kind === "end") return;
            if (record.kind !== "state") continue;
            // #945: a view not understood is said and passed over (it was taken for a dropped stream, and hid why)
            const parsed = HostViewSchema.safeParse(recordJson(record, z.unknown()));
            if (!parsed.success) {
              // said once for each way it fails (every record of a battle's stream may)
              const why = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ").slice(0, 300);
              if (!unread.has(why)) {
                unread.add(why);
                log(`a room view wasn't understood: ${why}`);
              }
              continue;
            }
            // (a stream counts as working once a view of it is understood: one whose views never are is given up on)
            failures = 0;
            view = parsed.data;
            notify();
          }
        } catch {
          // a refused or dropped stream: tried again below, a few times
        }
        if (signal.aborted || ++failures > MAX_REOPENS) return;
        await sleep(retryDelayMs, signal);
      }
    } finally {
      closed = true;
      notify();
    }
  })();

  let left = false;
  const leave = async () => {
    if (left) return;
    left = true;
    await act({ kind: "leave" }).catch(() => {});
    done.abort();
    await watching;
  };

  let late = false;
  const deadline =
    options.startWithinMs === undefined
      ? null
      : setTimeout(() => {
          late = true;
          notify();
        }, options.startWithinMs);
  const until = async (test: (state: HostView) => boolean, what: string): Promise<HostView> => {
    for (;;) {
      if (view && test(view)) return view;
      if (signal.aborted) throw new Error("aborted");
      if (closed) throw new Error(`the room closed before ${what}`);
      if (late) throw new Error(`the battle hadn't started ${Math.round(options.startWithinMs! / 1000)} s after the room was made (waiting until ${what})`);
      await nextChange();
    }
  };

  let ticket: HostTicket;
  try {
    await options.onRoom?.(code);
    let first = await until(() => true, "the room was shown");
    if (options.arena) {
      // an arena: the host gives up its seat (Blue's) and watches; both sides are the AIs'
      if (options.settings) await act({ kind: "settings", patch: options.settings });
      await act({ kind: "watch" });
      first = await until((state) => (state.you ?? null) === null && openSeat(state, "blue") !== undefined, "the host watched");
    }
    const redSeat = openSeat(first, "red");
    if (!redSeat) throw new Error("the room has no open seat on Red");
    if (options.settings && !options.arena) await act({ kind: "settings", patch: options.settings });
    await act({ kind: "add_bot", seat: redSeat.id, ...(options.ai ? { ai: options.ai } : { bot: options.bot, callsign: options.callsign }) });
    if (options.blue) {
      // Blue's AI takes an open seat there, or one the host adds for it (a seat the host adds is the built-in AI's)
      let blueSeat = openSeat(view ?? first, "blue");
      if (!blueSeat) {
        await act({ kind: "add_seat", side: "blue" });
        blueSeat = openSeat(await until((state) => openSeat(state, "blue") !== undefined, "a seat opened on Blue"), "blue")!;
      }
      await act({ kind: "add_bot", seat: blueSeat.id, ...(options.blue.ai ? { ai: options.blue.ai } : { bot: options.blue.bot, callsign: options.blue.callsign }) });
    } else {
      // a seat the host adds is the built-in AI's: Blue's fighter
      await act({ kind: "add_seat", side: "blue" });
    }
    // (a watching host has no seat to ready)
    if (!options.arena) await act({ kind: "ready", ready: true });
    log(options.blue ? "waiting for the AIs to take their seats" : "waiting for the AI to take its seat");
    await until((state) => state.canStart === true, "the AIs were ready");
    await act({ kind: "start" });
    const battleKind = options.arena ? "watch" : "battle";
    const battle = await until((state) => state.phase.kind === battleKind && state.phase.ticket !== undefined, "the battle began");
    ticket = battle.phase.ticket!;
    log(`battle ${ticket.battle} started`);
    if (options.arena) {
      // the arena's clock: the host's (1, or 2 to 8)
      const speed = Math.round(options.arena.speed);
      if (speed > 1) await act({ kind: "clock", speed: Math.min(8, speed) });
    } else {
      // the host's seat fields nothing: end its preparation so the battle needn't wait for it
      await postJson(
        `${ticket.address.replace(/\/+$/, "")}/battles/${encodeURIComponent(ticket.battle)}/up`,
        host,
        { seq: Date.now(), items: [{ id: 0, order: { kind: "ready" }, queued: false }] },
        fetcher,
      );
    }
  } catch (error) {
    // a room that didn't get its battle isn't left behind, with the AIs seated in it
    await leave();
    throw error;
  } finally {
    if (deadline) clearTimeout(deadline);
  }

  return {
    code,
    ticket,
    ended: async ({ maxMs = HOSTED_BATTLE_MAX_MS, signal: stop } = {}) => {
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        notify();
      }, maxMs);
      stop?.addEventListener("abort", notify, { once: true });
      try {
        for (;;) {
          if (stop?.aborted) return "stopped";
          if (view && !IN_BATTLE.has(view.phase.kind)) return "over";
          if (closed) return options.signal?.aborted ? "stopped" : "closed";
          if (timedOut) return "timeout";
          await nextChange();
        }
      } finally {
        clearTimeout(timer);
        stop?.removeEventListener("abort", notify);
      }
    },
    leave,
    summary: () => {
      const arena = (view as { arena?: { summary?: unknown } } | null)?.arena;
      return arena?.summary ?? null;
    },
  };
}
