import type { Logger } from "pino";
import { hostRoom, type HostedRoom, type RoomEnd } from "@/lib/armata/host";
import type { Fetcher } from "@/lib/armata/stream";
import type { MapSize } from "@/schemas/entities/tnn";

/**
 * An agent duel, hosted by the agent worker: a room (#945: a public arena the host watches) with one agent on Red and the other on Blue (each seated
 * by its credential), the battle started once both are ready, the host staying in the room until it is over (a
 * battle every person has left ends), then leaving. No database here: the worker hands in a recorder.
 */

/** How long the agents have to take their seats and the battle to start. */
export const DUEL_START_WITHIN_MS = 3 * 60_000;
/** The longest a duel is watched before the host leaves (which ends its battle). */
export const DUEL_MAX_MS = 75 * 60_000;
/** #945: how long an arena's host waits for the room's view after its battle (its `arena.summary`) once the agents say it's over */
export const ARENA_SUMMARY_WAIT_MS = 15_000;
/** How often the agents' own records are read for the battle's end (the room may stay in its battle phase a while). */
export const DUEL_OVER_POLL_MS = 10_000;

export interface DuelSeat {
  agentId: string;
  name: string;
  /** the agent's X-Player: never leaves the server */
  credential: string;
  ai?: string;
}

/** #945: one step of a duel's hosting, as it happened (for debugging with armata.game). */
export interface DuelTraceLine {
  at: string;
  line: string;
}

/** the most steps a duel keeps (a long battle's reopened streams add a few): the first, and the last DUEL_TRACE_LAST */
export const DUEL_TRACE_MAX = 80;
const DUEL_TRACE_LAST = 10;

/** #945: any 32-hex-digit credential (an X-Player) in a duel's text masked: its detail and trace are shown to debuggers */
export const redactCredentials = (text: string): string => text.replace(/\b[0-9a-f]{32}\b/gi, "…");

export interface DuelToHost {
  id: string;
  blue: DuelSeat;
  red: DuelSeat;
  /** #945: an arena (a public room the host watches, anyone can watch on armata.game) at this clock speed */
  arena?: { speed: number };
  /** #965: the room's map size (the host's settings, before anyone is seated); none: Armata's default */
  mapSize?: MapSize;
}

export interface DuelRecorder {
  /** the room is made (the agents are being seated) */
  hosting(room: string): Promise<void>;
  /** the battle started */
  playing(info: { room: string; battle: string }): Promise<void>;
  /** (#945: an arena's result rows as the room showed them, when it had them; what the host did, step by step) */
  finished(outcome: { status: "done" | "failed"; detail: string; summary?: unknown; trace?: DuelTraceLine[] }): Promise<void>;
  /** whether the agents' own records say the battle is over */
  battleOver(battle: string): Promise<boolean>;
}

export interface DuelOptions {
  duel: DuelToHost;
  lobby: string;
  recorder: DuelRecorder;
  log: Logger;
  /** the worker stopping */
  signal: AbortSignal;
  /** why an agent can't take its seat now (not run by this worker, in another battle), or null when it can */
  unavailable(agentId: string): string | null;
  host?: typeof hostRoom;
  fetcher?: Fetcher;
  startWithinMs?: number;
  maxMs?: number;
  overPollMs?: number;
}

/** A callsign the room shows for an agent: its name, as short as the game's own. */
export const callsignOf = (name: string) => name.slice(0, 16);

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What the duel's detail says once its battle is over, by why the wait ended. */
export function endDetail(end: RoomEnd | "recorded", maxMs: number): string {
  if (end === "over" || end === "recorded") return "Battle over";
  if (end === "closed") return "The room closed";
  if (end === "timeout") return `Stopped after ${Math.round(maxMs / 60_000)} minutes (the most a duel lasts)`;
  return "Stopped";
}

/** Hosts one duel from start to end; resolves with how it ended (it never throws: a failure is recorded). */
export async function runDuel(options: DuelOptions): Promise<"done" | "failed"> {
  const { duel, recorder, log, signal } = options;
  const host = options.host ?? hostRoom;
  const startWithinMs = options.startWithinMs ?? DUEL_START_WITHIN_MS;
  const maxMs = options.maxMs ?? DUEL_MAX_MS;
  const overPollMs = options.overPollMs ?? DUEL_OVER_POLL_MS;
  // the duel's end is recorded once; a database that can't take it is logged (the worker's start fails it later)
  // #945: what the host did, step by step, kept with the duel
  const trace: DuelTraceLine[] = [];
  const step = (line: string) => {
    // the first ones, and always the last few (how it ended)
    if (trace.length >= DUEL_TRACE_MAX) trace.splice(DUEL_TRACE_MAX - DUEL_TRACE_LAST, 1);
    trace.push({ at: new Date().toISOString(), line: redactCredentials(line).slice(0, 400) });
  };
  const finish = async <S extends "done" | "failed">(status: S, detail: string, summary?: unknown): Promise<S> => {
    detail = redactCredentials(detail);
    step(`${status}: ${detail}`);
    await recorder.finished({ status, detail, trace, ...(summary != null ? { summary } : {}) }).catch((error: unknown) => log.error({ duel: duel.id, err: error }, "could not record the duel's end"));
    return status;
  };
  const fail = (detail: string) => {
    log.warn({ duel: duel.id, detail }, "duel failed");
    return finish("failed", detail);
  };

  for (const seat of [duel.blue, duel.red]) {
    const reason = options.unavailable(seat.agentId);
    if (reason) return fail(`${seat.name} can't play: ${reason}`);
  }

  log.info({ duel: duel.id, blue: duel.blue.name, red: duel.red.name }, "hosting a duel");
  step(`hosting ${duel.blue.name} (Blue) vs ${duel.red.name} (Red)${duel.arena ? `, an arena at ${duel.arena.speed}x` : ""}${duel.mapSize ? `, a ${duel.mapSize} map` : ""}`);
  let room: HostedRoom;
  try {
    room = await host({
      lobby: options.lobby,
      bot: duel.red.credential,
      ai: duel.red.ai,
      callsign: callsignOf(duel.red.name),
      blue: { ...(duel.blue.ai ? { ai: duel.blue.ai } : {}), bot: duel.blue.credential, callsign: callsignOf(duel.blue.name) },
      startWithinMs,
      ...(duel.arena ? { arena: duel.arena } : {}),
      ...(duel.mapSize ? { settings: { map: { size: duel.mapSize } } } : {}),
      onRoom: (code) => recorder.hosting(code),
      log: (line) => {
        step(line);
        log.info({ duel: duel.id }, line);
      },
      fetcher: options.fetcher,
      signal,
    });
  } catch (error) {
    if (signal.aborted) return fail("The agent worker stopped before the battle started");
    return fail(`The battle didn't start: ${message(error)}`);
  }

  try {
    await recorder.playing({ room: room.code, battle: room.ticket.battle });
    log.info({ duel: duel.id, room: room.code, battle: room.ticket.battle }, "duel started");

    // the agents' records are a second way to see the end: the room may show its battle a while after it
    const recorded = new AbortController();
    const stop = AbortSignal.any([signal, recorded.signal]);
    const polling = (async () => {
      while (!stop.aborted) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, overPollMs);
          stop.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
        });
        if (stop.aborted) return;
        if (await recorder.battleOver(room.ticket.battle).catch(() => false)) recorded.abort();
      }
    })();
    const end = await room.ended({ maxMs, signal: stop });
    const byRecords = recorded.signal.aborted && !signal.aborted;
    recorded.abort();
    await polling;
    step(`the battle ended: ${byRecords ? "the agents' records said so" : end}`);

    if (signal.aborted) return await fail("The agent worker stopped during the battle");
    const detail = endDetail(end === "stopped" ? "recorded" : end, maxMs);
    log.info({ duel: duel.id, room: room.code, end }, "duel over");
    // an arena's result comes with the room's view after its battle: the agents' records may say the end first
    if (duel.arena && end !== "over" && room.summary() == null) await room.ended({ maxMs: ARENA_SUMMARY_WAIT_MS, signal });
    return await finish("done", detail, room.summary());
  } catch (error) {
    return await fail(message(error));
  } finally {
    await room.leave();
  }
}
