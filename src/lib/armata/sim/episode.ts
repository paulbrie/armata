import type { CommanderOrder } from "@/schemas/armata/orders";
import { PlainViewSchema } from "@/schemas/armata/view";
import type { OrderOutcome } from "@/schemas/entities/agent";
import { emptyMemory, type Commander } from "@/lib/armata/commanders/types";
import { orderOutcomes, toWireOrders, unitNamesOf } from "@/lib/armata/orders";
import { buildSituation, type Situation } from "@/lib/armata/situation";
import type { MapInfo, SimGame } from "@/lib/armata/sim/types";

/**
 * One battle played offline, start to end: our side's commander against the built-in AI, deciding every
 * `decideEveryS` seconds of battle time, as the online runner does against a battle server (the same
 * `Commander`, the same situation, the same wire orders). What the tiny nets train on. Pure: the simulation
 * is behind `SimGame`.
 */

export interface EpisodeDecision {
  situation: Situation;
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
  /** the clock (tests) */
  now?: () => number;
}

export async function playEpisode(options: EpisodeOptions): Promise<EpisodeResult> {
  const { game, map, commander, signal } = options;
  const now = options.now ?? Date.now;
  const started = now();
  const hz = map.context.tickHz;
  const every = Math.max(1, Math.round((options.decideEveryS ?? 10) * hz));
  const maxTicks = Math.round((options.maxS ?? 600) * hz);

  const memory = emptyMemory();
  let gesture = 0;
  let decisions = 0;
  let refused = 0;
  let readySent = false;
  let preparationLooks = 0;
  let finished = false;
  let situation: Situation;

  let step = await game.look(signal);
  for (;;) {
    situation = buildSituation(map.context, PlainViewSchema.parse(step.observation ?? { tick: step.tick }));
    finished = step.finished || situation.result !== null;
    if (finished || step.tick >= maxTicks) break;
    signal?.throwIfAborted();

    const decision = await commander.decide({ context: map.context, situation, memory, instructions: [] }, signal);
    const orders: CommanderOrder[] = [...decision.orders];
    // as online: ready after the first purchases (or on the second look), so preparation never waits on us
    if (situation.phase === "preparation" && !readySent) {
      const buys = orders.some((order) => order.kind === "confirm_purchase");
      if ((buys || preparationLooks >= 1) && !orders.some((order) => order.kind === "ready")) orders.push({ kind: "ready" });
      preparationLooks += 1;
    }
    if (orders.some((order) => order.kind === "ready")) readySent = true;
    memory.plan = decision.plan;
    decisions += 1;

    const wire = toWireOrders(orders, ++gesture);
    step = await game.step(
      wire.map((order) => ({ player: map.player, order })),
      Math.min(every, maxTicks - step.tick),
      signal,
    );
    const acks = step.acks.filter((entry) => entry.player === map.player).map((entry) => entry.ack);
    const outcomes = orderOutcomes(orders, { acks, refused: [] }, map.context, unitNamesOf(situation));
    refused += outcomes.filter((outcome) => outcome.status !== "admitted" || outcome.refusedUnits.length).length;
    memory.recent = [
      ...memory.recent,
      {
        timeS: situation.timeS,
        orders: outcomes.map((outcome) => outcome.label),
        problems: outcomes.filter((outcome) => outcome.status !== "admitted").map((outcome) => `${outcome.label}: ${outcome.error}`),
      },
    ].slice(-3);
    options.onDecision?.({ situation, orders, outcomes });
  }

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
    decisions,
    refused,
    ms: now() - started,
  };
}
