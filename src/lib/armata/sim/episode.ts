import type { CommanderOrder, WireOrder } from "@/schemas/armata/orders";
import type { GameReport } from "@/lib/armata/sim/frames";
import { PlainViewSchema } from "@/schemas/armata/view";
import type { OrderOutcome } from "@/schemas/entities/agent";
import { emptyMemory, type Commander } from "@/lib/armata/commanders/types";
import { orderOutcomes, toWireOrders, unitNamesOf } from "@/lib/armata/orders";
import { buildSituation, type Situation } from "@/lib/armata/situation";
import type { MapInfo, SimGame } from "@/lib/armata/sim/types";
import type { SimTickResult } from "@/schemas/armata/sim";

/**
 * One battle played offline, start to end: our side's commander against the built-in AI, deciding every
 * `decideEveryS` seconds of battle time, as the online runner does against a battle server (the same
 * `Commander`, the same situation, the same wire orders). What the tiny nets train on. Pure: the simulation
 * is behind `SimGame`.
 */

export interface EpisodeDecision {
  situation: Situation;
  /** what the commander said of it (#416: a watch's decision log) */
  rationale?: string;
  orders: CommanderOrder[];
  outcomes: OrderOutcome[];
}

export interface EpisodeResult {
  ticks: number;
  timeS: number;
  /** the battle ended by itself (not cut at `maxS`) */
  finished: boolean;
  result: Situation["result"];
  scores: { us: number; them: number };
  /** objectives held at the end */
  held: { us: number; them: number };
  /** own units alive at the end, and the enemies we saw then */
  own: number;
  enemies: number;
  decisions: number;
  /** orders the game refused (whole or for some units) */
  refused: number;
  /** wall-clock milliseconds */
  ms: number;
  /** a watch's decision log (#416): a line per decision, what was ordered and what the game refused */
  log?: string[];
  /** a test game's match report in short (#416, sim/frames.ts `reportOf`) */
  report?: GameReport;
}

export interface EpisodeOptions {
  game: SimGame;
  map: MapInfo;
  commander: Commander;
  decideEveryS?: number;
  /** battle time after which the game is cut and judged as it stands */
  maxS?: number;
  signal?: AbortSignal;
  onDecision?: (decision: EpisodeDecision) => void;
  /**
   * A frame every n seconds of battle (the lab's battle movie): the ticks between two decisions are stepped in
   * runs of n seconds and `onFrame` is called after each (and once at the start). The game plays the same: our
   * orders still go in at the decisions only.
   */
  frameEveryS?: number;
  onFrame?: (step: SimTickResult) => void | Promise<void>;
  /** the clock (tests) */
  now?: () => number;
}

/** Where a side stands in the preparation phase: whether it said ready, and how many decisions it made there. */
export interface PreparationState {
  readySent: boolean;
  looks: number;
}

export const startPreparation = (): PreparationState => ({ readySent: false, looks: 0 });

/**
 * As online: ready after the first purchases (or on the second look), so preparation never waits on us. Adds the
 * `ready` order to `orders` when it is due; `state` is updated.
 */
export function addReady(situation: Situation, orders: CommanderOrder[], state: PreparationState): void {
  if (situation.phase === "preparation" && !state.readySent) {
    const buys = orders.some((order) => order.kind === "confirm_purchase");
    if ((buys || state.looks >= 1) && !orders.some((order) => order.kind === "ready")) orders.push({ kind: "ready" });
    state.looks += 1;
  }
  if (orders.some((order) => order.kind === "ready")) state.readySent = true;
}

/**
 * One side at the table: its commander, memory and bookkeeping. It looks at its view, decides (with `ready` added as
 * online), and reads back what the game made of its orders. A game has one (`playEpisode`), a duel two (`playDuel`).
 */
class Seat {
  readonly memory = emptyMemory();
  private gesture = 0;
  private readonly preparation = startPreparation();
  decisions = 0;
  refused = 0;
  situation!: Situation;
  private last: { situation: Situation; rationale?: string; orders: CommanderOrder[] } | null = null;

  constructor(
    readonly map: MapInfo,
    private readonly commander: Commander,
    /** the order's side, given when the game's own side isn't this seat's (a duel's second side) */
    private readonly side?: string,
  ) {}

  see(observation: unknown, tick: number): Situation {
    this.situation = buildSituation(this.map.context, PlainViewSchema.parse(observation ?? { tick }));
    return this.situation;
  }

  async decide(signal?: AbortSignal): Promise<{ player: string; order: WireOrder; side?: string }[]> {
    const situation = this.situation;
    const decision = await this.commander.decide({ context: this.map.context, situation, memory: this.memory, instructions: [] }, signal);
    const orders: CommanderOrder[] = [...decision.orders];
    addReady(situation, orders, this.preparation);
    this.memory.plan = decision.plan;
    this.decisions += 1;
    this.last = { situation, rationale: decision.rationale, orders };
    const player = this.map.player;
    return toWireOrders(orders, ++this.gesture).map((order) => (this.side ? { player, order, side: this.side } : { player, order }));
  }

  /** What the game made of the last decision's orders (its acks among all the step's). */
  settle(step: SimTickResult): EpisodeDecision {
    const { situation, rationale, orders } = this.last!;
    const acks = step.acks.filter((entry) => entry.player === this.map.player).map((entry) => entry.ack);
    const outcomes = orderOutcomes(orders, { acks, refused: [] }, this.map.context, unitNamesOf(situation));
    this.refused += outcomes.filter((outcome) => outcome.status !== "admitted" || outcome.refusedUnits.length).length;
    this.memory.recent = [
      ...this.memory.recent,
      {
        timeS: situation.timeS,
        orders: outcomes.map((outcome) => outcome.label),
        problems: outcomes.filter((outcome) => outcome.status !== "admitted").map((outcome) => `${outcome.label}: ${outcome.error}`),
      },
    ].slice(-3);
    return { situation, rationale, orders, outcomes };
  }

  result(finished: boolean, ms: number): EpisodeResult {
    const situation = this.situation;
    return {
      ticks: situation.tick,
      timeS: situation.timeS,
      finished,
      result: situation.result,
      scores: situation.scores ?? { us: 0, them: 0 },
      held: {
        us: situation.objectives.filter((objective) => objective.owner === "us").length,
        them: situation.objectives.filter((objective) => objective.owner === "them").length,
      },
      own: situation.own.length,
      enemies: situation.enemies.length,
      decisions: this.decisions,
      refused: this.refused,
      ms,
    };
  }
}

/** n ticks with these orders: in one call, or in runs of `frameTicks` with a frame after each. */
async function advance(
  game: SimGame,
  orders: Parameters<SimGame["step"]>[0],
  ticks: number,
  frameTicks: number,
  onFrame: EpisodeOptions["onFrame"],
  signal?: AbortSignal,
): Promise<SimTickResult> {
  if (!frameTicks) return game.step(orders, ticks, signal);
  let left = ticks;
  let first: SimTickResult | null = null;
  let last: SimTickResult;
  do {
    last = await game.step(first ? [] : orders, Math.min(frameTicks, left), signal);
    first ??= last;
    left -= Math.min(frameTicks, left);
    await onFrame!(last);
  } while (left > 0 && !last.finished);
  // the decision's acks came back with its first run
  return { ...last, acks: first.acks };
}

export async function playEpisode(options: EpisodeOptions): Promise<EpisodeResult> {
  const { game, map, signal } = options;
  const now = options.now ?? Date.now;
  const started = now();
  const hz = map.context.tickHz;
  const every = Math.max(1, Math.round((options.decideEveryS ?? 10) * hz));
  const maxTicks = Math.round((options.maxS ?? 600) * hz);
  const frameTicks = options.onFrame && options.frameEveryS ? Math.max(1, Math.round(options.frameEveryS * hz)) : 0;
  const seat = new Seat(map, options.commander);
  let finished = false;

  let step = await game.look(signal);
  if (frameTicks) await options.onFrame!(step);
  for (;;) {
    const situation = seat.see(step.observation, step.tick);
    finished = step.finished || situation.result !== null;
    if (finished || step.tick >= maxTicks) break;
    signal?.throwIfAborted();
    const orders = await seat.decide(signal);
    step = await advance(game, orders, Math.min(every, maxTicks - step.tick), frameTicks, options.onFrame, signal);
    options.onDecision?.(seat.settle(step));
  }
  return seat.result(finished, now() - started);
}

export interface DuelOptions {
  /** the game, on a duel's map (no built-in AI): its own side is `us`'s */
  game: SimGame;
  /** the side the result is told for, and its commander */
  us: { map: MapInfo; commander: Commander };
  /** the other side: its map (its seat: player, context) and commander */
  them: { map: MapInfo; commander: Commander };
  /** a side's view now (the game's own side's comes with each step) */
  view: (side: string) => unknown;
  decideEveryS?: number;
  maxS?: number;
  signal?: AbortSignal;
  /** after each of our decisions */
  onDecision?: (decision: EpisodeDecision) => void;
  now?: () => number;
}

/**
 * A duel (#416): two commanders, one a side, on a map with no built-in AI, deciding at the same ticks (their orders
 * go in together), as two players online. The result is `us`'s, as `playEpisode`'s.
 */
export async function playDuel(options: DuelOptions): Promise<EpisodeResult> {
  const { game, signal } = options;
  const now = options.now ?? Date.now;
  const started = now();
  const hz = options.us.map.context.tickHz;
  const every = Math.max(1, Math.round((options.decideEveryS ?? 10) * hz));
  const maxTicks = Math.round((options.maxS ?? 600) * hz);
  const us = new Seat(options.us.map, options.us.commander);
  const them = new Seat(options.them.map, options.them.commander, options.them.map.side);
  let finished = false;

  let step = await game.look(signal);
  for (;;) {
    const situation = us.see(step.observation, step.tick);
    them.see(options.view(options.them.map.side), step.tick);
    finished = step.finished || situation.result !== null;
    if (finished || step.tick >= maxTicks) break;
    signal?.throwIfAborted();
    const [ours, theirs] = await Promise.all([us.decide(signal), them.decide(signal)]);
    step = await game.step([...ours, ...theirs], Math.min(every, maxTicks - step.tick), signal);
    options.onDecision?.(us.settle(step));
    them.settle(step);
  }
  return us.result(finished, now() - started);
}
