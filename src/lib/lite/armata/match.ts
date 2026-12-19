import type { WireOrder } from "@/schemas/armata/orders";
import type { SimTickResult } from "@/schemas/armata/sim";
import { PlainViewSchema, type PlainView } from "@/schemas/armata/view";
import type { BattleContext } from "@/lib/armata/situation";
import { frameOf, killKey, killsOf, type BattleFrame, type BattleKill } from "@/lib/armata/sim/frames";
import { toWireOrders } from "@/lib/armata/orders";
import type { RewardWeights } from "../sim";
import { ARMATA_KINDS as KINDS, type ArmataKind as UnitKind } from "./kinds";
import type { CoverMap } from "./cover";
import { Ledgers, type SideLedger } from "./ledger";
import { LiteSeat, type SeatOptions, type SeatScript } from "./seat";
import type { KindTally } from "./standoff";

/**
 * #733, one battle on Armata's engine played by lite's networks: blue's seat (its networks), and red's when red is
 * networks too (a duel's map: self-play, or networks chosen to play East), else Armata's built-in AI, which the
 * engine plays itself inside `step()`. Each second of battle both sides' views are read (the other side's for what
 * blue's fire did to it), the seats add up their rewards and give their orders, and the game runs on.
 * Training uses a timed horizon. Full evaluations wait for the game's own result.
 */

/** The game as a match needs it (the lab's `WasmGame`): orders in, ticks run, either side's view. */
export interface ArmataGame {
  step(orders: { player: string; order: WireOrder; side?: string }[], ticks: number, signal?: AbortSignal): Promise<SimTickResult>;
  /** a side's plain view now (the decoder's, undecoded by our schema) */
  view(side: string): unknown;
}

/** A side's seat in the battle: its briefing's context and player, and its networks by slot. */
export interface MatchSeat {
  context: BattleContext;
  player: string;
  brains: Float32Array[];
  /** A saved side can have a different network width from the match's default. */
  hidden?: number;
  links?: SeatOptions["links"];
  filterRequests?: boolean;
  /** #733: this seat's kinds split across the zones (absent: the match's `splitZones`) */
  splitZones?: boolean;
  /** #772: rules play this seat in place of its networks (`brains` unused) */
  script?: SeatScript;
  /** #930: the least of a kind this seat's commander keeps (`SeatOptions.drill`) */
  drill?: SeatOptions["drill"];
  /** #945: these kinds' units by a script's rules, the rest by the networks (`SeatOptions.scriptedUnits`) */
  scriptedUnits?: SeatOptions["scriptedUnits"];
  /** #945: deterministic experts by kind (`SeatOptions.experts`) */
  experts?: SeatOptions["experts"];
}

export interface MatchOptions {
  game: ArmataGame;
  blue: MatchSeat;
  /** red by networks (a duel's map); null: Armata's built-in AI */
  red: MatchSeat | null;
  hidden: number;
  rewards: RewardWeights;
  /** seconds of fighting, after the preparation (the networks read the time against it) */
  duration: number;
  /** Override the fighting limit independently of the clock input. Infinity plays to the game's end. */
  stopAfterS?: number;
  /** seconds of battle between two looks */
  everyS?: number;
  /** the map's houses and tree lines (`cover.ts`), for the cover reward and the cover the units take */
  cover?: CoverMap;
  /** #733: the commander's decisions told in words (the battle shown) */
  explain?: boolean;
  /** #733: each kind's units split across the zones (`SeatOptions.splitZones`) */
  splitZones?: boolean;
  /** the preparation at most this long (seconds), should a side never say ready */
  preparationMaxS?: number;
  signal?: AbortSignal;
  /** each look (the battle watched: its frames) */
  onLook?: (look: MatchLook) => void;
}

export interface MatchLook {
  tick: number;
  timeS: number;
  /** seconds of fighting (0 in the preparation) */
  fightingS: number;
  frame: BattleFrame;
  kills: BattleKill[];
  views: Record<string, PlainView>;
  seats: { blue: LiteSeat; red: LiteSeat | null };
  /** each side's credits received, reimbursed and spent, and its fills, so far */
  ledgers: Record<string, SideLedger>;
}

/** A battle's outcome, as lite's trainer reads it (blue: the side its networks play). */
export interface ArmataBattleResult {
  score: { blue: number; red: number };
  zones: { blue: number; red: number };
  alive: { blue: number; red: number };
  /** units each side fielded in all */
  start: { blue: number; red: number };
  /** blue's networks' rewards by slot: the kinds' (`KINDS` order), then the commander's */
  rewards: number[];
  /** seconds of fighting */
  time: number;
  bought: Record<UnitKind, number>;
  /** ticks played */
  ticks: number;
  /** blue's orders the game refused */
  refused: number;
  /** as Armata judges it: its own result when the match ended, else the score when it was cut (even: a draw) */
  outcome: "won" | "lost" | "draw";
  /** #770: Armata ended it (its own result); false: cut at the battle's length (`duration`) */
  decided: boolean;
  /**
   * #930: blue's units by kind as the standoff judges them (`LiteSeat.tally`: rounds fired, seconds exposed, units
   * lost); absent from a battle worker built before it
   */
  tally?: Record<UnitKind, KindTally>;
}

const DEFAULT_EVERY_S = 1;
const PREPARATION_MAX_S = 120;

export async function playArmataMatch(options: MatchOptions): Promise<ArmataBattleResult> {
  const { game, blue, red } = options;
  const everyS = options.everyS ?? DEFAULT_EVERY_S;
  const context = blue.context;
  const blueSide = context.me.side;
  const redSide = context.enemySide;
  const seat = (each: MatchSeat) =>
    new LiteSeat({ context: each.context, hidden: each.hidden ?? options.hidden, brains: each.brains, rewards: options.rewards, duration: options.duration, cover: options.cover, explain: options.explain, links: each.links, filterRequests: each.filterRequests, splitZones: each.splitZones ?? options.splitZones, script: each.script, drill: each.drill, scriptedUnits: each.scriptedUnits, experts: each.experts });
  const blueSeat = seat(blue);
  const redSeat = red ? seat(red) : null;
  const ticks = Math.max(1, Math.round(context.tickHz * everyS));
  const killsSeen = new Set<string>();
  const mostRounds = new Map<string, number>();
  const gesture = { blue: 0, red: 0 };
  let tick = 0;
  let finished = false;
  let views: Record<string, PlainView> = {};
  // each side's player (its wallet): ours, and the other side's (a seat of ours, or the built-in AI's)
  const redPlayer = red?.player ?? context.players.find((player) => player.side === redSide)?.id ?? "";
  const ledgers = new Ledgers({ [blueSide]: blue.player, [redSide]: redPlayer }, { tickHz: context.tickHz, price: (kind) => context.units[kind]?.cost ?? undefined });

  for (;;) {
    options.signal?.throwIfAborted();
    const rawBlue = game.view(blueSide);
    const rawRed = game.view(redSide);
    const viewBlue = PlainViewSchema.parse(rawBlue ?? { tick });
    const viewRed = PlainViewSchema.parse(rawRed ?? { tick });
    tick = viewBlue.tick;
    views = { [blueSide]: viewBlue, [redSide]: viewRed };
    const timeS = tick / context.tickHz;
    const frame = frameOf(
      context,
      [
        { side: blueSide, view: viewBlue, raw: rawBlue },
        { side: redSide, view: viewRed, raw: rawRed },
      ],
      mostRounds,
    );
    const kills: BattleKill[] = [];
    for (const raw of [rawBlue, rawRed]) {
      for (const kill of killsOf(context, raw)) {
        const key = killKey(kill);
        if (killsSeen.has(key)) continue;
        killsSeen.add(key);
        kills.push(kill);
      }
    }
    kills.sort((a, b) => a.tick - b.tick);
    const lookOf = (side: string) => ({
      tick,
      timeS,
      view: side === blueSide ? viewBlue : viewRed,
      enemy: side === blueSide ? viewRed : viewBlue,
      frame,
      kills,
      // the other seat's resales (a duel): gone from its view, not destroyed
      enemyResold: side === blueSide ? redSeat?.resoldIds : blueSeat.resoldIds,
      // #945: the view as it came (its projectiles: an expert's missiles)
      raw: side === blueSide ? rawBlue : rawRed,
    });
    const blueLook = lookOf(blueSide);
    blueSeat.observe(blueLook);
    const redLook = redSeat ? lookOf(redSide) : null;
    if (redSeat && redLook) redSeat.observe(redLook);
    ledgers.look(tick, { [blueSide]: rawBlue, [redSide]: rawRed }, frame.units, { [blueSide]: blueSeat.resoldIds, [redSide]: redSeat?.resoldIds });
    options.onLook?.({ tick, timeS, fightingS: blueSeat.fightingS(timeS), frame, kills, views, seats: { blue: blueSeat, red: redSeat }, ledgers: ledgers.now() });

    const cutAfter = options.stopAfterS ?? options.duration;
    const over =
      finished ||
      (cutAfter === Infinity && viewBlue.skirmish?.result != null) ||
      (blueSeat.startS !== null && timeS - blueSeat.startS >= cutAfter) ||
      (blueSeat.startS === null && timeS >= (options.preparationMaxS ?? PREPARATION_MAX_S) + cutAfter);
    if (over) break;

    const orders: { player: string; order: WireOrder; side?: string }[] = [];
    const blueOrders = toWireOrders(blueSeat.decide(blueLook), ++gesture.blue);
    for (const order of blueOrders) orders.push({ player: blue.player, order });
    const redOrders = red && redSeat && redLook ? toWireOrders(redSeat.decide(redLook), ++gesture.red) : [];
    for (const order of redOrders) orders.push({ player: red!.player, order, side: redSide });
    const stepped = await options.game.step(orders, ticks, options.signal);
    finished = stepped.finished;
    // what the game made of each side's orders (the acks come in the orders' order)
    const acks = stepped.acks.map((each) => each.ack);
    blueSeat.settle(blueOrders, acks.slice(0, blueOrders.length));
    redSeat?.settle(redOrders, acks.slice(blueOrders.length));
  }

  const held = (side: string) => (views[blueSide]?.skirmish?.objectives ?? []).filter((objective) => objective.owner === side).length;
  const [scoreBlue, scoreRed] = views[blueSide]?.skirmish?.scores ?? [0, 0];
  const mine = (side: string, idx: number) => (views[side]?.own ?? []).filter((unit) => unit.owner === null || unit.owner === idx).length;
  const redIndex = red?.context.me.index ?? context.players.find((player) => player.side === redSide)?.index ?? -1;
  const finalTime = tick / context.tickHz;
  // blue and red as Armata names them ([blue, red] scores): our side may be either
  const usBlue = blueSide === "blue";
  const result = views[blueSide]?.skirmish?.result ?? null;
  const ours = usBlue ? scoreBlue : scoreRed;
  const theirs = usBlue ? scoreRed : scoreBlue;
  const outcome: ArmataBattleResult["outcome"] = result
    ? result === "draw"
      ? "draw"
      : result === blueSide
        ? "won"
        : "lost"
    : ours > theirs
      ? "won"
      : ours < theirs
        ? "lost"
        : "draw";
  // the outcome pays both seats (a duel's red the other way round)
  blueSeat.finish(outcome);
  redSeat?.finish(outcome === "won" ? "lost" : outcome === "lost" ? "won" : "draw");
  return {
    outcome,
    decided: result !== null || finished,
    score: { blue: Math.round(usBlue ? scoreBlue : scoreRed), red: Math.round(usBlue ? scoreRed : scoreBlue) },
    zones: { blue: held(blueSide), red: held(redSide) },
    alive: { blue: mine(blueSide, context.me.index), red: redIndex >= 0 ? mine(redSide, redIndex) : (views[redSide]?.own.length ?? 0) },
    start: { blue: blueSeat.fielded.size, red: Math.max(blueSeat.enemyFielded.size, redSeat?.fielded.size ?? 0) },
    rewards: [...blueSeat.rewards],
    time: blueSeat.fightingS(finalTime),
    bought: { ...blueSeat.bought },
    ticks: tick,
    refused: blueSeat.refused,
    tally: Object.fromEntries(KINDS.map((kind) => [kind, { ...blueSeat.tally[kind] }])) as Record<UnitKind, KindTally>,
  };
}

/** Slots a side's networks fill on Armata: one per kind, then the commander's. */
export const ARMATA_SLOTS = KINDS.length + 1;
