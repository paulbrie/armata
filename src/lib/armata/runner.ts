import type { Logger } from "pino";
import type { Briefing } from "@/schemas/armata/briefing";
import { BattleStatusSchema, StreamOpenSchema, type Ticket } from "@/schemas/armata/lobby";
import { DECISION_TEXT_MAX, type CommanderDecision, type CommanderOrder, type WireOrder } from "@/schemas/armata/orders";
import { PlainViewSchema, type PlainView } from "@/schemas/armata/view";
import type { AgentStatus, BattleStatus, Commander as CommanderKind, DecisionSnapshot, LiveState, OrderOutcome } from "@/schemas/entities/agent";
import { BattleConnection, UnsupportedBattleApiError, type SendResult } from "@/lib/armata/battle";
import type { ViewDecoder } from "@/lib/armata/decoder";
import { registerAi, registeredSeats, RegistrationError, seatUpdates, takeSeat } from "@/lib/armata/lobby";
import { orderOutcomes, toWireOrders, unitNamesOf } from "@/lib/armata/orders";
import { buildBattleContext, buildSituation, snapshotOf, type BattleContext, type Situation } from "@/lib/armata/situation";
import { LiveTracker } from "@/lib/armata/live";
import { ArmataHttpError, publicationTick, publicationWords, recordJson, type Fetcher } from "@/lib/armata/stream";
import { emptyMemory, lastLines, type Commander, type CommanderMemory, type CommanderPayload, type Instruction } from "@/lib/armata/commanders/types";
import { WatcherBoard, type WatcherNote } from "@/lib/armata/annotations";

/**
 * One AI seat, played end to end (developer docs, "A whole session"): wait on the seat stream, take the seat
 * in the room that names it, read the briefing, decode every record of the battle stream, and every
 * `decisionIntervalMs` (and at once when the phase changes) ask the commander for orders, send them, and
 * record what happened. Decisions run beside the stream: a slow commander never stalls the decoding.
 * A person's instructions (the chat beside the game) are polled during the battle: a new one makes the next
 * decision due at once, and every decision gets the battle's instructions so far. The agent's general
 * instructions (standing orders for every battle) are polled with them: a change, too, makes a decision due.
 */

export interface DecisionRecord {
  tick: number;
  timeS: number;
  phase: string;
  commander: CommanderKind;
  model: string | null;
  situation: Situation;
  snapshot: DecisionSnapshot;
  plan: string;
  rationale: string;
  /** #454: why each choice, in full ("" when the commander gives none) */
  explanation: string;
  orders: WireOrder[];
  outcomes: OrderOutcome[];
  /** the instructions the commander had, oldest first */
  instructions: string[];
  /** the agent's general instructions the commander had ("" = none) */
  generalInstructions: string;
  /** the new ones this decision read (null-free ids; empty when the commander failed) */
  seenInstructionIds: number[];
  /** the commander's answer to the new ones ("" for none) */
  reply: string;
  error: string | null;
  durationMs: number;
  /** #454: exactly what the commander was sent (Claude's prompt); null for local commanders */
  payload: CommanderPayload | null;
}

export interface BattleOutcome {
  status: BattleStatus;
  result: string | null;
  scores: { us: number; them: number } | null;
}

/** Where the runner reports to (the worker writes it to the database). */
export interface AgentRecorder {
  status(update: { status: AgentStatus; detail: string | null; room: string | null }): Promise<void>;
  battleStarted(info: { room: string; ticket: Ticket; briefing: Briefing; context: BattleContext }): Promise<string>;
  decision(battleId: string, record: DecisionRecord): Promise<void>;
  /** the person's instructions for this battle with an id above `afterId`, oldest first */
  instructions(battleId: string, afterId: number): Promise<{ id: number; text: string }[]>;
  /** the agent's general instructions as they are now (none when absent) */
  generalInstructions?(): Promise<string>;
  /** the battle as it stands (`live.ts`), every `LIVE_EVERY_MS` while it runs and once at its end */
  live?(battleId: string, state: LiveState): Promise<void>;
  battleEnded(battleId: string, outcome: BattleOutcome): Promise<void>;
}

export interface AgentRunnerOptions {
  observeSeat?: (room: string, seat: string | null) => void;
  legacyOnline?: (online: boolean) => void;
  lobby: string;
  credential: string;
  registration?: { key: string; name: string; online: (id: string | null) => void };
  commander: Commander;
  recorder: AgentRecorder;
  decoderFactory: () => ViewDecoder;
  /**
   * #945: look for armata.game's current decoder now (a battle's stream that doesn't open or decode was likely
   * published by a newer build than the decoder in use: HNYMM4, 2026-12-15, kept the previous one for 50 minutes);
   * with `decoderVersion`, the version `decoderFactory` makes now
   */
  refreshDecoder?: () => Promise<unknown>;
  decoderVersion?: () => string;
  decisionIntervalMs: number;
  log: Logger;
  signal: AbortSignal;
  fetcher?: Fetcher;
  /** wait before reopening a dropped lobby or battle stream */
  retryDelayMs?: number;
  /** a battle stream silent this long is dead: reopen it (it sends a record every tick) */
  stallMs?: number;
  /** a battle unreachable this long is over for us (its server went away without an end record) */
  giveUpMs?: number;
  /** how often to look for new instructions during a battle */
  instructionPollMs?: number;
  /**
   * #945: show the people watching what the agent's units are "thinking" (armata.game's annotations for watchers: a
   * Training network's units' choices, else the commander's plan); on unless false
   */
  annotate?: boolean;
}

/** #945: watchers' notes go out at most this often (the server allows a burst of 6, then 2 a second) */
export const ANNOTATE_EVERY_MS = 2000;

/** The instructions a commander is shown: the latest ones of the battle. */
export const MAX_INSTRUCTIONS = 12;
/** the live view's state is written this often (the Commander extension polls every 2 s) */
export const LIVE_EVERY_MS = 2000;

/** How long the version error stays on the status line before the runner asks for its seat again. */
const UNSUPPORTED_API_RETRY_MS = 5 * 60_000;

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", finish, { once: true });
  });

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Runs until the signal aborts: waits to be seated, plays each room that seats it, waits again. */
export async function runAgent(options: AgentRunnerOptions): Promise<void> {
  const { recorder, log, signal } = options;
  const retryDelayMs = options.retryDelayMs ?? 3000;
  const registration = options.registration;
  let previousSeat: string | null = null;
  let failures = 0;
  let lastWarning = "";
  let warnedAt = 0;
  while (!signal.aborted) {
    let nextRetryMs = retryDelayMs;
    try {
      await recorder.status({ status: "waiting", detail: "Waiting to be seated in a room", room: null });
      const connection = { lobby: options.lobby, signal, fetcher: options.fetcher };
      const ai = registration && await registerAi({ ...connection, key: registration.key, name: registration.name });
      const updates = ai && registration
        ? registeredSeats({ ...connection, credential: ai.credential, online: () => registration.online(ai.id) })
        : seatUpdates({ ...connection, credential: options.credential, onOpen: () => options.legacyOnline?.(true) });
      for await (const update of updates) {
        failures = 0;
        if (update === null) {
          previousSeat = null;
          await recorder.status({ status: "waiting", detail: "Waiting to be seated in a room", room: null });
          continue;
        }
        const room = typeof update === "string" ? update : update.room;
        const credential = typeof update === "string" ? options.credential : update.credential;
        const seat = typeof update === "string" ? null : JSON.stringify([room, update.seat, credential]);
        if (seat && seat === previousSeat) continue;
        options.observeSeat?.(room, typeof update === "string" ? null : update.seat);
        log.info({ room }, "seated");
        await recorder.status({ status: "seated", detail: `Seated in room ${room}: readying`, room });
        try {
          await playRoom({ ...options, room, credential });
          previousSeat = seat;
          // the seat stream speaks again when the seat changes (the room ends, or another seats it)
          await recorder.status({ status: "seated", detail: `Battle over in room ${room}`, room });
        } catch (error) {
          if (signal.aborted) break;
          if (error instanceof UnsupportedBattleApiError) nextRetryMs = Math.max(retryDelayMs, UNSUPPORTED_API_RETRY_MS);
          log.warn({ room, err: message(error) }, "the room went without a battle");
          await recorder.status({ status: "error", detail: `Room ${room}: ${message(error)}`, room });
          // ask again where this AI sits now
          break;
        }
      }
    } catch (error) {
      if (signal.aborted) break;
      const unknown = error instanceof ArmataHttpError && error.status === 403 && /"refused"\s*:\s*"unknown_ai"/.test(error.body);
      const detail = unknown ? "Armata does not recognize this AI. Check owner registration." :
        error instanceof ArmataHttpError ? "Seat stream failed (HTTP " + error.status + ")" : message(error);
      if (detail !== lastWarning || Date.now() - warnedAt >= 300000) {
        log.warn({ err: detail }, "Armata lobby connection failed");
        lastWarning = detail;
        warnedAt = Date.now();
      }
      await recorder.status({ status: "error", detail, room: null }).catch(() => {});
      // A registration refusal stops this agent until restart. Arena duel retries cannot reconnect it.
      if (error instanceof RegistrationError || (unknown && !registration)) return;
      nextRetryMs = Math.min(60000, retryDelayMs * 2 ** Math.min(failures++, 6)) * (0.5 + Math.random() / 2);
    } finally {
      registration?.online(null);
      if (!registration) options.legacyOnline?.(false);
    }
    await sleep(nextRetryMs, signal);
  }
  await recorder.status({ status: "offline", detail: null, room: null }).catch(() => {});
}

async function playRoom(options: AgentRunnerOptions & { room: string }): Promise<void> {
  const { recorder, log, signal } = options;
  const ticket = await takeSeat({ lobby: options.lobby, credential: options.credential, room: options.room, signal, fetcher: options.fetcher });
  const battle = new BattleConnection(ticket, options.credential, options.fetcher);
  const briefing = await battle.briefing();
  const context = buildBattleContext(briefing);
  const battleId = await recorder.battleStarted({ room: options.room, ticket, briefing, context });
  log.info({ room: options.room, battle: ticket.battle, player: ticket.player }, "battle started");
  await recorder.status({ status: "playing", detail: playingDetail(context, options.room, null), room: options.room });
  const outcome = await playBattle({ ...options, battle, context, battleId });
  await recorder.battleEnded(battleId, outcome);
  log.info({ room: options.room, ...outcome }, "battle over");
}

/** The agent's status line while it plays, with what keeps it from deciding when something does (#449). */
function playingDetail(context: BattleContext, room: string, trouble: string | null): string {
  return `Playing ${context.me.side} in room ${room}${trouble ? ` · ${trouble}` : ""}`;
}

interface BattlePlay extends AgentRunnerOptions {
  room: string;
  battle: BattleConnection;
  context: BattleContext;
  battleId: string;
}

/** a battle looks for a newer decoder at most this often (each look fetches armata.game's decoder files) */
export const DECODER_LOOK_MS = 30_000;
/** how long a battle waits for that look (armata.game may be slow mid-deploy: the battle goes on reopening meanwhile) */
export const DECODER_LOOK_WAIT_MS = 20_000;

async function playBattle(play: BattlePlay): Promise<BattleOutcome> {
  const { battle, context, signal, log } = play;
  let decoder = play.decoderFactory();
  let decoderBuild = play.decoderVersion?.() ?? null;
  let decoderLookedAt = -Infinity;
  /**
   * #945: a stream whose opening the decoder refuses (its layout: a newer build's): armata.game's current decoder looked
   * for (at most every DECODER_LOOK_MS), and a newer one than the battle's taken into use from the next keyframe. True
   * when it was. (Not on a record that doesn't decode: a lost record, which a keyframe mends with the same decoder.)
   */
  const newerDecoder = async (failure: unknown): Promise<boolean> => {
    if (!play.refreshDecoder || !play.decoderVersion) return false;
    // (the throttle guards the fetch only: a newer one already loaded, by a slow look finished behind or another
    // battle's, is taken at once)
    if (play.decoderVersion() === decoderBuild && Date.now() - decoderLookedAt >= DECODER_LOOK_MS) {
      decoderLookedAt = Date.now();
      // (bounded, and over when the agent stops: a slow look finishes behind, for the next try)
      const look = play.refreshDecoder().catch((error: unknown) => log.warn({ err: message(error) }, "could not look for a newer decoder"));
      await Promise.race([look, sleep(DECODER_LOOK_WAIT_MS, signal)]);
      if (signal.aborted) return false;
    }
    const now = play.decoderVersion();
    if (now === decoderBuild) return false;
    log.info({ from: decoderBuild, to: now, err: message(failure) }, "the battle's stream refused the decoder: armata.game's newer one in use");
    decoder.free?.();
    decoder = play.decoderFactory();
    decoderBuild = now;
    return true;
  };
  const memory: CommanderMemory = emptyMemory();
  const ticksPerSecond = Math.max(1, Math.round(context.tickHz));

  let after: number | null = null;
  let opened = false;
  let ended: BattleStatus | null = null;
  let deciding: Promise<void> | null = null;
  let lastDecisionAt = 0;
  let lastPhase: string | null = null;
  let gesture = 0;
  const preparation = { decisions: 0, readySent: false };

  // #449: what keeps the agent from deciding (a view that doesn't read, a stream that doesn't decode, a failed
  // decision) goes on its status line, not only in the log: "Playing" alone hid it. A good decision clears it.
  let trouble: string | null = null;
  const reportTrouble = (next: string | null): void => {
    if (next === trouble) return;
    trouble = next;
    void play.recorder
      .status({ status: "playing", detail: playingDetail(context, play.room, next), room: play.room })
      .catch((failure) => log.warn({ err: message(failure) }, "could not report the agent's status"));
  };
  let undecodable = 0;

  // the person's instructions: fetched in the background; `seenUpTo` = the last one a decision read,
  // `triedUpTo` = the last one a decision was started with (a failed decision doesn't retry on every tick)
  const instructions: { id: number; text: string }[] = [];
  let seenUpTo = 0;
  let triedUpTo = 0;
  let fetchingInstructions = false;
  // the general instructions as last read, and as the last decision was started with
  let general = "";
  let generalTried: string | null = null;
  const fetchInstructions = async (): Promise<void> => {
    if (fetchingInstructions) return;
    fetchingInstructions = true;
    try {
      const [fresh, standing] = await Promise.all([
        play.recorder.instructions(play.battleId, instructions.at(-1)?.id ?? 0),
        play.recorder.generalInstructions?.() ?? Promise.resolve(""),
      ]);
      for (const item of fresh) if (item.id > (instructions.at(-1)?.id ?? 0)) instructions.push(item);
      general = standing.trim();
    } catch (failure) {
      log.warn({ err: message(failure) }, "could not read the instructions");
    } finally {
      fetchingInstructions = false;
    }
  };
  const instructionDue = () => (instructions.at(-1)?.id ?? 0) > triedUpTo || (generalTried !== null && general !== generalTried);
  await fetchInstructions();
  const instructionPoll = setInterval(() => void fetchInstructions(), play.instructionPollMs ?? 2000);

  // #767: a commander that plays the seat itself is asked every second of battle (its decisions are written to the
  // feed every decision interval, with the orders of the seconds between: `pending`)
  const everySecond = play.commander.pace === "second";
  let pending: { orders: WireOrder[]; outcomes: OrderOutcome[]; rationale: string[]; explanation: string[]; errors: string[]; last: DecisionRecord | null } | null = null;
  let lastWrittenAt = 0;
  let recordedPhase: string | null = null;
  /** the error last written (one that persists is written once an interval, not every second) */
  let recordedError: string | null = null;

  // (read through a function: the decisions that set it run beside the loop)
  const lastUnwritten = (): DecisionRecord | null => pending?.last ?? null;

  const writeDecision = async (record: DecisionRecord): Promise<void> => {
    await play.recorder.decision(play.battleId, record).catch((failure) => log.error({ err: message(failure) }, "could not record a decision"));
    log.info(
      { tick: record.tick, orders: record.outcomes.length, admitted: record.outcomes.filter((o) => o.status === "admitted").length, error: record.error, ms: record.durationMs },
      "decided",
    );
  };
  let lastSecond = -1;

  // the battle as it stands, for the live view (the Army tab): on its own clock, apart from the decisions (a slow
  // decision doesn't hold it up; a network's every-second decisions don't speed it up)
  const live = new LiveTracker(context);
  let liveAt = 0;
  let liveWriting: Promise<void> | null = null;
  const writeLive = (): Promise<void> => {
    const state = live.state(play.commander.liveLines?.() ?? []);
    if (!state || !play.recorder.live) return Promise.resolve();
    return play.recorder.live(play.battleId, state).catch((failure) => log.warn({ err: message(failure) }, "could not record the live state"));
  };

  const readView = (): { plain: PlainView; raw: unknown } | null => {
    const raw = decoder.plainView();
    const parsed = PlainViewSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      log.warn({ issue }, "the view doesn't read as expected");
      reportTrouble(`no decision: the battle's view doesn't read (${issue ? `${issue.path.join(".") || "view"}: ${issue.message}` : "?"})`);
      return null;
    }
    return { plain: parsed.data, raw };
  };

  // #945: what the agent's units are "thinking", for the people watching (armata.game's annotations): a commander's own
  // notes (a Training network's units' choices), else its plan at our entry; only what changed, every few seconds
  const watchers = new WatcherBoard();
  let annotatedAt = -Infinity;
  let annotating = false;
  let annotationRefused: string | null = null;
  let refusedInARow = 0;
  const showWatchers = async (decision: CommanderDecision): Promise<void> => {
    if (play.annotate === false || annotating || Date.now() - annotatedAt < ANNOTATE_EVERY_MS) return;
    annotating = true;
    annotatedAt = Date.now();
    // a debugging aid: nothing here may stop the battle (a throw is logged, not left to end the worker)
    try {
      const wanted: WatcherNote[] = play.commander.annotations?.() ?? (decision.plan.trim() ? [{ id: "plan", text: `Plan: ${decision.plan}`, at: [context.home[0]!, context.home[1]!] }] : []);
      const change = watchers.next(wanted);
      if (!change) return;
      const reply = await battle.annotate(change);
      // taken: up; refused or lost: asked for again next time (a refusal logged once, until it changes)
      const refused = "refused" in reply ? reply.refused : null;
      if (!refused) watchers.posted(change);
      // refused again and again (the battle over, a server without notes): asked less and less often, a minute apart at most
      refusedInARow = refused ? refusedInARow + 1 : 0;
      if (refused) annotatedAt = Date.now() + Math.min(60_000, ANNOTATE_EVERY_MS * 2 ** refusedInARow) - ANNOTATE_EVERY_MS;
      if (refused && refused !== annotationRefused) log.warn({ refused }, "the watchers' notes were refused");
      annotationRefused = refused;
    } catch (failure) {
      log.warn({ err: failure }, "the watchers' notes failed");
    } finally {
      annotating = false;
    }
  };

  const decide = async (view: { plain: PlainView; raw: unknown }): Promise<void> => {
    const started = Date.now();
    const situation = buildSituation(context, view.plain);
    let decision: CommanderDecision | null = null;
    let error: string | null = null;
    const given: Instruction[] = instructions
      .slice(-MAX_INSTRUCTIONS)
      .map((item) => ({ id: item.id, text: item.text, fresh: item.id > seenUpTo }));
    triedUpTo = Math.max(triedUpTo, given.at(-1)?.id ?? 0);
    const standing = general;
    generalTried = standing;
    try {
      decision = await play.commander.decide({ context, situation, memory, instructions: given, general: standing, ...(everySecond ? { view } : {}) }, signal);
    } catch (failure) {
      error = `The commander failed: ${message(failure)}`;
    }
    reportTrouble(error ? `the last decision failed: ${error.replace(/^The commander failed: /, "").slice(0, 200)}` : null);
    const orders: CommanderOrder[] = [...(decision?.orders ?? [])];
    // the agent readies after the first purchases (or on its second look), so preparation never stalls on it (one
    // that plays the seat itself readies when it's done)
    if (situation.phase === "preparation" && !preparation.readySent && !everySecond) {
      const buys = orders.some((order) => order.kind === "confirm_purchase");
      if ((buys || preparation.decisions >= 1) && !orders.some((order) => order.kind === "ready")) orders.push({ kind: "ready" });
      preparation.decisions += 1;
    }
    if (orders.some((order) => order.kind === "ready")) preparation.readySent = true;

    const wire = toWireOrders(orders, ++gesture);
    let result: SendResult | null = null;
    if (wire.length && !signal.aborted) {
      try {
        result = await battle.send(wire, { perSecond: context.rules.ordersPerS, signal });
      } catch (failure) {
        error = [error, `Sending failed: ${message(failure)}`].filter(Boolean).join(" ");
      }
    }
    if (wire.length) play.commander.settle?.(wire, result);
    const outcomes = orderOutcomes(orders, result, context, unitNamesOf(situation));
    live.decided(orders, outcomes, { ms: Date.now() - started, failed: error !== null, timeS: situation.timeS });
    if (decision) void showWatchers(decision);
    const seen = decision ? given.filter((item) => item.fresh).map((item) => item.id) : [];
    if (decision) {
      memory.plan = decision.plan;
      seenUpTo = Math.max(seenUpTo, given.at(-1)?.id ?? 0);
    }
    memory.recent = [
      ...memory.recent,
      {
        timeS: situation.timeS,
        orders: outcomes.map((outcome) => outcome.label),
        problems: outcomes.flatMap((outcome) => [
          ...(outcome.status === "admitted" ? [] : [`${outcome.label}: ${outcome.error}`]),
          ...outcome.refusedUnits.map((unit) => `${outcome.label}: unit ${unit}`),
        ]),
      },
    ].slice(-3);

    let recorded = { orders: wire, outcomes, rationale: decision?.rationale ?? "", explanation: decision?.explanation?.trim() ?? "", error };
    let write = true;
    if (everySecond) {
      // this second's with those since the last written; written when the interval is up, at a change of phase, a new
      // failure, or a person's instruction seen (the rest wait in `pending`; the battle's end writes them too)
      pending ??= { orders: [], outcomes: [], rationale: [], explanation: [], errors: [], last: null };
      pending.orders.push(...wire);
      pending.outcomes.push(...outcomes);
      if (recorded.rationale) pending.rationale.push(recorded.rationale);
      if (recorded.explanation) pending.explanation.push(recorded.explanation);
      if (error) pending.errors.push(error);
      write = started - lastWrittenAt >= play.decisionIntervalMs || situation.phase !== recordedPhase || (error !== null && error !== recordedError) || seen.length > 0;
      recorded = {
        orders: [...pending.orders],
        outcomes: [...pending.outcomes],
        rationale: lastLines(pending.rationale, DECISION_TEXT_MAX.rationale),
        explanation: lastLines(pending.explanation, DECISION_TEXT_MAX.explanation),
        error: pending.errors.length ? [...new Set(pending.errors)].join(" ") : null,
      };
      if (write) {
        pending = null;
        lastWrittenAt = started;
        recordedPhase = situation.phase;
        recordedError = error;
      }
    }

    const record: DecisionRecord = {
      tick: situation.tick,
      timeS: situation.timeS,
      phase: situation.phase,
      commander: play.commander.kind,
      model: play.commander.model,
      situation,
      snapshot: snapshotOf(situation),
      plan: decision?.plan ?? memory.plan ?? "",
      rationale: recorded.rationale,
      explanation: recorded.explanation,
      orders: recorded.orders,
      outcomes: recorded.outcomes,
      instructions: given.map((item) => item.text),
      generalInstructions: standing,
      seenInstructionIds: seen,
      reply: seen.length ? (decision?.reply.trim() ?? "") : "",
      error: recorded.error,
      durationMs: Date.now() - started,
      payload: play.commander.lastPayload ?? null,
    };
    if (!write) {
      if (pending) pending.last = record;
      return;
    }
    await writeDecision(record);
  };

  const stallMs = play.stallMs ?? 20_000;
  const giveUpMs = play.giveUpMs ?? 90_000;
  let lastRecordAt = Date.now();
  let outageSince: number | null = null;

  try {
    while (!signal.aborted && ended === null) {
      // a stream that goes silent is aborted and reopened from the last record handled
      const stream = new AbortController();
      const watchdog = setInterval(() => {
        if (Date.now() - lastRecordAt > stallMs) stream.abort();
      }, Math.min(1000, stallMs));
      try {
        for await (const record of battle.stream({ after, signal: AbortSignal.any([signal, stream.signal]) })) {
          lastRecordAt = Date.now();
          outageSince = null;
          if (record.kind === "end") {
            ended = "finished";
            break;
          }
          if (record.kind === "status") {
            const { status } = recordJson(record, BattleStatusSchema);
            if (status === "finished" || status === "failed") {
              ended = status;
              break;
            }
            continue;
          }
          if (record.kind === "open") {
            const open = recordJson(record, StreamOpenSchema);
            if (open.resume === "keyframe" || !opened) {
              if (!open.layout) throw new Error("the stream opened without a layout");
              try {
                decoder.open(open.layout);
              } catch (failure) {
                // (refused: likely a newer build's stream; the stream is reopened from a keyframe either way)
                await newerDecoder(failure);
                after = null;
                opened = false;
                throw failure;
              }
              opened = true;
            }
            continue;
          }
          // chat, unknown kinds: pass over them, counting their id as handled
          if (record.kind !== "publication" || !opened) {
            after = record.id;
            continue;
          }
          let fresh: boolean;
          try {
            fresh = decoder.decode(publicationWords(record));
            undecodable = 0;
          } catch (failure) {
            // a record that doesn't follow the last (one was lost): start again from a keyframe
            undecodable += 1;
            log.warn({ err: message(failure), times: undecodable }, "a battle record doesn't decode; starting again from a keyframe");
            if (undecodable >= 3) reportTrouble(`no decision: the battle stream doesn't decode (${message(failure).slice(0, 120)})`);
            after = null;
            opened = false;
            break;
          }
          after = record.id;
          if (!fresh) continue;
          if (!liveWriting && Date.now() - liveAt >= LIVE_EVERY_MS) {
            liveAt = Date.now();
            const seen = readView();
            if (seen) {
              live.look(seen.plain, seen.raw);
              liveWriting = writeLive().finally(() => (liveWriting = null));
            }
          }
          if (deciding) continue;

          const tick = publicationTick(record);
          const second = Math.floor(tick / ticksPerSecond);
          // every second of battle (#767), or every decision interval
          const due = everySecond ? second !== lastSecond : Date.now() - lastDecisionAt >= play.decisionIntervalMs || instructionDue();
          const phaseCheck = tick % ticksPerSecond === 0;
          if (!due && !phaseCheck) continue;
          const view = readView();
          if (!view) continue;
          const phase = view.plain.skirmish?.phase ?? null;
          const phaseChanged = phase !== lastPhase;
          lastPhase = phase;
          if (!due && !phaseChanged) continue;
          if (phase === "finished") continue;

          lastSecond = second;
          deciding = decide(view).finally(() => {
            deciding = null;
            lastDecisionAt = Date.now();
          });
        }
      } catch (error) {
        if (signal.aborted) break;
        // docs, "Requests": 404 no such battle, 410 a battle that has ended
        if (error instanceof ArmataHttpError && (error.status === 404 || error.status === 410)) {
          log.info({ status: error.status }, "the battle is gone");
          ended = error.status === 410 ? "finished" : "abandoned";
          break;
        }
        log.warn({ err: stream.signal.aborted ? `silent for ${Math.round(stallMs / 1000)} s` : message(error) }, "battle stream dropped; reopening");
      } finally {
        clearInterval(watchdog);
      }
      if (ended !== null || signal.aborted) break;
      outageSince ??= Date.now();
      if (Date.now() - outageSince > giveUpMs) {
        log.warn("the battle has been unreachable too long; leaving it");
        ended = "abandoned";
        break;
      }
      await sleep(play.retryDelayMs ?? 1000, signal);
      lastRecordAt = Date.now();
    }

  } finally {
    clearInterval(instructionPoll);
  }
  if (deciding) await Promise.race([deciding, sleep(5000)]);
  // #767: the seconds since the last decision written (their orders went to the game)
  const unwritten = lastUnwritten();
  if (unwritten) await writeDecision(unwritten);
  const final = opened ? readView() : null;
  const situation = final ? buildSituation(context, final.plain) : null;
  // the live view's last state: the battle as it ended
  if (liveWriting) await Promise.race([liveWriting, sleep(5000)]);
  if (final) live.look(final.plain, final.raw);
  await writeLive();
  return {
    status: ended ?? "abandoned",
    result: situation?.result ?? null,
    scores: situation?.scores ?? null,
  };
}
