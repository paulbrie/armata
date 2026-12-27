import type { Army, MapSize } from "@/schemas/entities/tnn";
import { createBrainRunner, initParams, paramCount, upgradeParams, UNIT_NET, type NetShape } from "./brain";
import { commandsNow, COMMANDER_NET, createCommanderRunner, scriptedPurchase } from "./commander";
import { EVAL_SEEDS } from "./defaults";
import { gaussian, seededRandom } from "./map";
import { scriptedAction } from "./scripted";
import { buy, createWorld, result, step, type Action, type BattleResult, type RewardWeights } from "./sim";
import { armyWith, KINDS, rosterKinds, type AbilityOverrides, type Roster, type UnitKind } from "./units";
import type { ArmataKind } from "./armata/kinds";
import { meanTally, type KindTally } from "./armata/standoff";
import { isLiteScript, type LiteExpert, type LiteScript } from "./armata/script-names";
import type { RuleSet } from "./armata/rules";

/**
 * #469, the lite trainer: evolution strategies, one network per blue unit and one for its commander (the last slot).
 * A generation plays `population` battles
 * in antithetic pairs (each unit's weights + σε, then − σε, on the same map); each unit's network then moves along
 * its own noise, weighted by the ranks of its own rewards (Adam). Then the networks as they are now play the
 * evaluation maps: that's the generation's score.
 */

export interface LiteConfig {
  /** battles per generation (even) */
  population: number;
  sigma: number;
  learningRate: number;
  hidden: number;
  /** seconds per battle */
  duration: number;
  blue: Roster;
  /**
   * red: plain rules (on Armata: its built-in AI), nobody, a copy of blue's own networks (#474, self-play: refreshed
   * every `selfEvery` generations), #772 the Sentinel (`armata/script.ts`: fixed rules of ours, a duel's map), or a
   * pool of them (`pool`: each pair of a generation plays one, so the networks learn to answer more than one way of
   * fighting)
   */
  opponent: "scripted" | "none" | "self" | "sentinel" | "pool";
  /**
   * The opponents of a "pool" training: `ai:easy|medium|hard` (Armata's AI at that level), `sentinel`, or
   * `save:<id>` (networks kept on the server, frozen, a duel's map)
   */
  pool: string[];
  /**
   * A pool's battles go more to the opponents it still loses to (each one's training battles won lately, `poolWeight`),
   * the ones it always beats now and then; off: each opponent in turn
   */
  poolFocus: boolean;
  /**
   * Focus: the networks that learn, by name (a kind's, as `slotNames` gives them, or `commander`); the others play as
   * they are, unperturbed, so the ones that learn read their own nudges alone. None: all of them
   */
  train: (ArmataKind | "commander")[];
  /**
   * #930, a drill: West's commander keeps at least this many of a kind (those lost bought again), bought before its
   * own choice and saved for while it can't pay, in training and evaluation alike; so a kind it never buys has battles
   * to learn from with the commander frozen. None: it buys as it chooses
   */
  drill: Partial<Record<ArmataKind, number>>;
  /**
   * #945, deterministic experts: a kind's units played by a rule written by hand (`armata/experts.ts`: "apache", the
   * helicopters close to the front, pulling back from missiles), in training, evaluation and live play alike
   */
  experts: LiteExpert[];
  /** #945, rule sets built on the settings card (`armata/rules.ts`): their kinds' units play by their rows */
  ruleSets: RuleSet[];
  /** generations between evaluations (a run's last is judged too); in between, a generation shows the last one's */
  evalEvery: number;
  /** the evaluation's maps: the first of `EVAL_SEEDS` */
  evalMaps: number;
  /** an evaluation `REVERT_DROP` of its maps below the best one so far goes back to the best networks */
  keepBest: boolean;
  selfEvery: number;
  /** train on one map (`mapSeed`) instead of a new one per pair */
  sameMap: boolean;
  /** fog of war: each side knows only what its units see (both sides, the networks and red's rules alike) */
  fog: boolean;
  /** #470: Armata's credits: each side buys reinforcements (blue's commander decides, red buys answers) */
  economy: boolean;
  mapSeed: number;
  /** #473: each army's machines as the person changed them (only what differs from `ARMY`) */
  units: AbilityOverrides;
  /** #733, on Armata: the built-in AI's level (East) */
  difficulty: "easy" | "medium" | "hard";
  /** #733, on Armata: the maps training draws from (seeds 1 to `maps`; each made once by the server) */
  maps: number;
  /**
   * #733, on Armata: East's income. "armata": as Armata gives its built-in AI (medium +30 %, hard +60 %); "equal": the
   * same as West's (the bonus taken out of the battle's rules: West learns to fight before it learns to be outspent)
   */
  funding: "armata" | "equal";
  /** #733: Armata's map size the battles play on (small: 1.8 km, 3 zones; medium: 2.4 km, 5; large: 3 km, 7) */
  /** #733 Armata's map size; #945 "mixed": each map's size by its seed (small, medium or large: `sizeOf`) */
  mapSize: MapSize | "mixed";
  /** #733: each kind's units all to its highest-scored zone ("one"), or split across the zones by its zone scores */
  zones: "one" | "split";
  links: import("./armata/links").LinkMode;
  filterRequests: boolean;
  /**
   * #945, on Armata: the armies West plays (its faction), a map's by its seed (`armyOf`: the evaluation's maps spread
   * over them too); East keeps its own (Armata's AI and our scripts: Eastern)
   */
  armies: Army[];
}

export { DEFAULT_CONFIG, EVAL_SEEDS } from "./defaults";

/** The maps a generation is judged on when training goes over many: the settings' first `count` of `EVAL_SEEDS`. */
export const evalMapsOf = (count: number): number[] => EVAL_SEEDS.slice(0, Math.max(1, Math.min(EVAL_SEEDS.length, Math.round(count))));

export const EVAL_MAPS = evalMapsOf(3);

/** What a network plays: a unit of a kind, the reinforcements of a kind (#470, `reserve`: one per kind, `KINDS`' order), or the side's commander. */
export type SlotKind = UnitKind | "reserve" | "commander";

/** A slot's network shape. */
export const shapeOf = (kind: SlotKind): NetShape => (kind === "commander" ? COMMANDER_NET : UNIT_NET);

/**
 * The slots a roster has: its units (in `rosterKinds`' order), then the reinforcements' networks, one per kind (#470:
 * every unit bought of a kind plays that kind's), then the commander.
 */
export const slotKinds = (config: Pick<LiteConfig, "blue">): SlotKind[] => [...rosterKinds(config.blue), ...KINDS.map((): SlotKind => "reserve"), "commander"];

/** The unit kind a reinforcement slot plays (its place among the reserve slots), or null for another slot. */
export function reserveKindOf(kinds: SlotKind[], slot: number): UnitKind | null {
  if (kinds[slot] !== "reserve") return null;
  return KINDS[slot - kinds.indexOf("reserve")] ?? null;
}

/**
 * #733, how a population's networks are laid out and where its battles are played: lite's own simulator (`TINY_LAYOUT`:
 * the roster's units, the reinforcements, the commander) or Armata's engine (`armata/trainer.ts`: one network per kind,
 * then the commander). The evolution is the same.
 */
export interface SlotLayout {
  slotKinds(config: LiteConfig): SlotKind[];
  /** each slot's name, what `config.train` lists: the kind it plays, or `commander` */
  slotNames(config: LiteConfig): string[];
  shapeOf(kind: SlotKind): NetShape;
  /** a slot's fresh network */
  fresh(kind: SlotKind, hidden: number, random: () => number): Float32Array;
  /** the map a training pair plays (one draw of `random` at most) */
  mapFor(config: LiteConfig, random: () => number): number;
}

export interface Slot {
  kind: SlotKind;
  params: Float32Array;
  m: Float32Array;
  v: Float32Array;
}

export interface Population {
  config: LiteConfig;
  layout: SlotLayout;
  rewards: RewardWeights;
  slots: Slot[];
  /** self-play (#474): the copy of the networks red plays, and the generation it was taken at */
  rivals: Float32Array[] | null;
  rivalsAt: number;
  generation: number;
  /** Adam's step count */
  steps: number;
  random: () => number;
  /** a pool's opponents: the training battles won against each lately (decayed by `POOL_MEMORY` a generation) */
  poolRecord: Map<string, OpponentWins>;
}

export interface SlotStats {
  kind: SlotKind;
  /** its reward on the evaluation maps (mean) */
  reward: number;
}

export interface OpponentWins {
  wins: number;
  maps: number;
}

export interface GenerationStats {
  generation: number;
  /** the battles' mean reward per unit */
  meanReward: number;
  /** the evaluation, as the networks are now (means over its maps): per unit */
  evalReward: number;
  /** and the commander's */
  commanderReward: number;
  scoreBlue: number;
  scoreRed: number;
  zonesBlue: number;
  zonesRed: number;
  aliveBlue: number;
  aliveRed: number;
  /** evaluation maps blue won: destroyed more than it lost (even: held zones longer) */
  wins: number;
  maps: number;
  /** a pool's training: the evaluation's wins against each of its opponents (`wins`/`maps` count them all) */
  against?: Record<string, OpponentWins>;
  /** a pool's training: this generation's training battles against each opponent, and those won */
  trained?: Record<string, OpponentWins>;
  /** the evaluation shown is this earlier generation's (`evalEvery`: none this generation) */
  judged?: number;
  /** the best evaluation so far (on the same maps, against the same opponents) */
  best?: { generation: number; wins: number; maps: number };
  /** `keepBest`: the networks went back to the best ones, this generation's */
  reverted?: number;
  slots: SlotStats[];
  /**
   * #930, on Armata: the evaluation's battles by kind, a battle's mean: rounds fired (and at a target in reach on our
   * order), seconds within an enemy ground unit's reach, units lost (`armata/standoff.ts`); absent: none counted
   */
  conduct?: Partial<Record<ArmataKind, KindTally>>;
  /** milliseconds it took */
  ms: number;
}

export interface SavedSlot {
  kind: SlotKind;
  params: number[];
}

/**
 * The roster's networks: the n-th unit of a kind keeps the n-th saved network of that kind (so adding a tank keeps
 * every other unit's), the others start fresh; any of another size (hidden layer) starts fresh.
 */
export function createSlots(config: LiteConfig, random: () => number, saved?: SavedSlot[], layout: SlotLayout = TINY_LAYOUT): Slot[] {
  const seen = new Map<SlotKind, number>();
  return layout.slotKinds(config).map((kind) => {
    const nth = seen.get(kind) ?? 0;
    seen.set(kind, nth + 1);
    const shape = layout.shapeOf(kind);
    const size = paramCount(config.hidden, shape);
    const kept = saved?.filter((slot) => slot.kind === kind)[nth];
    // a network from before an input was added keeps its weights (the new input's 0)
    const upgraded = kept ? upgradeParams(kept.params, config.hidden, shape) : null;
    const params = upgraded ? Float32Array.from(upgraded) : layout.fresh(kind, config.hidden, random);
    return { kind, params, m: new Float32Array(size), v: new Float32Array(size) };
  });
}

/** Fresh weights; a unit's start out going its way at about half speed (its "go" leans on), rather than standing. */
function freshParams(kind: SlotKind, hidden: number, random: () => number): Float32Array {
  const params = initParams(hidden, random, shapeOf(kind));
  if (kind !== "commander") params[UNIT_NET.inputs * hidden + hidden] = 0.55;
  return params;
}

/** Lite's own simulator's layout (the home page's battle, until it plays Armata too). */
export const TINY_LAYOUT: SlotLayout = {
  slotKinds,
  slotNames: (config) => slotKinds(config).map((kind, slot, kinds) => (kind === "reserve" ? reserveKindOf(kinds, slot)! : kind)),
  shapeOf,
  fresh: freshParams,
  mapFor: (config, random) => (config.sameMap ? config.mapSeed : 1000 + Math.floor(random() * 1_000_000)),
};

export function createPopulation(
  config: LiteConfig,
  rewards: RewardWeights,
  options: { seed?: number; saved?: SavedSlot[]; generation?: number; layout?: SlotLayout } = {},
): Population {
  const random = seededRandom(options.seed ?? 1);
  const layout = options.layout ?? TINY_LAYOUT;
  return {
    config,
    layout,
    rewards,
    slots: createSlots(config, random, options.saved, layout),
    rivals: null,
    rivalsAt: 0,
    generation: options.generation ?? 0,
    steps: 0,
    random,
    poolRecord: new Map(),
  };
}

/**
 * A battle's world and how to advance it: blue by `brains` (one per slot); red by its rules, by nobody, or under
 * self-play by `rivals` (blue's layout: the same roster, its reinforcements, its commander). `rivals` left out: under
 * self-play blue's own `brains` (the battle watched); null: red by its rules whatever the settings (the evaluation's
 * yardstick); given: red plays them whatever the settings (self-play's copy, or the networks the evaluation is against).
 */
export function createMatch(config: LiteConfig, rewards: RewardWeights, brains: Float32Array[], mapSeed: number, seed = mapSeed, rivals?: Float32Array[] | null) {
  const world = createWorld({
    mapSeed,
    seed,
    duration: config.duration,
    blue: config.blue,
    red: config.opponent === "none" ? null : config.blue,
    rewards,
    fog: config.fog,
    army: armyWith(config.units),
    economy: config.economy,
  });
  const decide = createBrainRunner(config.hidden);
  const command = createCommanderRunner(config.hidden);
  // the commander's network: the slot after the units' and the reinforcements'
  const commander = brains[world.roster.blue + KINDS.length];
  // red by networks: those given (self-play's copy, or the evaluation's chosen ones), or under self-play blue's own
  const redBrains = config.opponent === "none" ? null : rivals ? rivals : rivals === undefined && config.opponent === "self" ? brains : null;
  const redCommander = redBrains?.[world.roster.red + KINDS.length];
  const actions: Action[] = world.units.map(() => ({ mx: 0, mz: 0, ride: 0 }));
  return {
    world,
    advance(): void {
      if (commandsNow(world)) {
        // blue's commander orders (and buys); red buys what answers what it knows of blue
        if (commander) world.orders.blue = command(world, "blue", commander).orders;
        if (redBrains) {
          // self-play: red's commander orders and buys as blue's does
          if (redCommander) world.orders.red = command(world, "red", redCommander).orders;
        } else {
          const answer = scriptedPurchase(world, "red");
          if (answer) buy(world, "red", answer);
        }
      }
      for (const unit of world.units) {
        if (!unit.alive) continue;
        actions[unit.id] =
          unit.side === "blue" ? decide(world, unit, brains[unit.slot]!) : redBrains ? decide(world, unit, redBrains[unit.slot]!) : scriptedAction(world, unit);
      }
      step(world, actions);
    },
  };
}

export function playBattle(config: LiteConfig, rewards: RewardWeights, brains: Float32Array[], mapSeed: number, seed = mapSeed, rivals?: Float32Array[] | null): BattleResult {
  const match = createMatch(config, rewards, brains, mapSeed, seed, rivals);
  while (!match.world.over) match.advance();
  return result(match.world);
}

/**
 * Centred ranks in [-0.5, 0.5]: only the order of the rewards counts. Equal rewards share their average rank, so a
 * pair that did equally (a kind bought in neither of its battles: both 0) moves its network nowhere, rather than a
 * full step one way or the other by the order they came in.
 */
export function centredRanks(values: number[]): number[] {
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const ranks = new Array<number>(values.length);
  const n = values.length;
  for (let start = 0; start < n; ) {
    let end = start;
    while (end + 1 < n && order[end + 1]!.value === order[start]!.value) end += 1;
    const rank = (start + end) / 2;
    for (let k = start; k <= end; k += 1) ranks[order[k]!.index] = n > 1 ? rank / (n - 1) - 0.5 : 0;
    start = end + 1;
  }
  return ranks;
}

/**
 * Centred ranks of each battle's reward among the battles against the same opponent (`jobs[k].opponent`, a pool's;
 * none: all together): a pool's hard opponent ranks low whatever the networks do, and would drown the others.
 */
export function opponentRanks(values: number[], jobs: readonly Pick<BattleJob, "opponent">[]): number[] {
  const groups = new Map<string, number[]>();
  values.forEach((_, index) => {
    const key = jobs[index]?.opponent ?? "";
    groups.set(key, [...(groups.get(key) ?? []), index]);
  });
  const ranks = new Array<number>(values.length).fill(0);
  for (const group of groups.values()) {
    const within = centredRanks(group.map((at) => values[at]!));
    group.forEach((at, k) => (ranks[at] = within[k]!));
  }
  return ranks;
}

const BETA1 = 0.9;
const BETA2 = 0.999;
const DECAY = 0.002;

/** One battle to play: blue's networks (by slot), the map, the battle's own seed. Plays the same anywhere. */
export interface BattleJob {
  brains: Float32Array[];
  mapSeed: number;
  seed: number;
  /** red's networks under self-play (#474); null: red by its rules (the evaluation) */
  rivals?: Float32Array[] | null;
  /** #733: red's kinds split across the zones (a save of its own setting: the home page's East); absent: the settings' */
  rivalSplit?: boolean;
  rivalLinks?: LiteConfig["links"];
  rivalFilterRequests?: boolean;
  /** #945: the rival save's deterministic experts and rule sets (its units of those kinds play by them, as West's do) */
  rivalExperts?: { experts: LiteExpert[]; ruleSets: RuleSet[] };
  /** #772: red played by a script of ours (`armata/script.ts`, a duel's map) rather than networks or Armata's AI; #931: by name */
  rivalScript?: LiteScript;
  /** Armata's AI's level for this battle (a pool's `ai:<level>`); absent: the settings' */
  difficulty?: LiteConfig["difficulty"];
  /** the pool's opponent it plays (its entry): a generation's networks are ranked against the same opponent */
  opponent?: string;
  /**
   * #945: the battle cut after this many seconds of fighting instead of the settings' `duration` (the home page's:
   * until Armata ends it, this at most); the networks still read the time against `duration`, as they trained
   */
  stopAfterS?: number;
}

/** A pool's networks kept on the server, fitted to the settings, by entry (`save:<id>`). */
export type LinkSettings = Pick<LiteConfig, "links" | "filterRequests">;
export type PoolSave = { slots: SavedSlot[]; settings?: LinkSettings };
export type PoolRivals = ReadonlyMap<string, Float32Array[] | { brains: Float32Array[]; settings?: LinkSettings }>;

export const POOL_LEVELS = ["easy", "medium", "hard"] as const;

/** The pool's opponents that can play now (a save not loaded yet waits); none: Armata's AI at the settings' level. */
export function poolOf(config: Pick<LiteConfig, "pool" | "difficulty">, rivals?: PoolRivals): string[] {
  const ready = config.pool.filter((entry) => (entry.startsWith("save:") ? !!rivals?.has(entry) : isLiteScript(entry) || POOL_LEVELS.some((level) => entry === `ai:${level}`)));
  return ready.length ? ready : [`ai:${config.difficulty}`];
}

/** A pool's evaluation: its fixed opponents (Armata's AI, our scripts), the yardstick; only saves: them. */
export function evaluationPool(config: Pick<LiteConfig, "pool" | "difficulty">, rivals?: PoolRivals): string[] {
  const all = poolOf(config, rivals);
  const fixed = all.filter((entry) => !entry.startsWith("save:"));
  return fixed.length ? fixed : all;
}

/** How much of a pool's record a generation keeps (~20 generations' memory). */
export const POOL_MEMORY = 0.95;
/** An opponent always beaten still gets this weight (against ~1 for one never beaten): now and then a pair. */
export const POOL_FLOOR = 0.05;

/**
 * How much an opponent of the pool is played under `poolFocus`: the share of its battles lost lately (none yet: half),
 * plus `POOL_FLOOR`.
 */
export function poolWeight(record?: OpponentWins): number {
  const rate = ((record?.wins ?? 0) + 0.5) / ((record?.maps ?? 0) + 1);
  return POOL_FLOOR + 1 - rate;
}

/**
 * Each pair's opponent: in turn (shifted a step each generation), or under focus by their weights, together (stochastic
 * universal sampling: each opponent its share of the pairs, rounded by one draw, its pairs side by side).
 */
export function pairOpponents(opponents: readonly string[], pairs: number, generation: number, record: ReadonlyMap<string, OpponentWins> | null, random: () => number): string[] {
  if (!record) return Array.from({ length: pairs }, (_, pair) => opponents[(pair + generation) % opponents.length]!);
  const weights = opponents.map((entry) => poolWeight(record.get(entry)));
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const start = random();
  const chosen: string[] = [];
  let at = 0;
  let reach = weights[0]!;
  for (let pair = 0; pair < pairs; pair += 1) {
    const pointer = ((start + pair) / pairs) * total;
    while (pointer >= reach && at < opponents.length - 1) reach += weights[(at += 1)]!;
    chosen.push(opponents[at]!);
  }
  return chosen;
}

/** A battle against one opponent of the pool. */
export function poolJob(entry: string, base: Pick<BattleJob, "brains" | "mapSeed" | "seed">, rivals?: PoolRivals): BattleJob {
  if (isLiteScript(entry)) return { ...base, rivals: null, rivalScript: entry, opponent: entry };
  if (entry.startsWith("save:")) {
    const rival = rivals?.get(entry);
    if (!rival || Array.isArray(rival)) return { ...base, rivals: rival ?? null, opponent: entry };
    return { ...base, rivals: rival.brains, opponent: entry, rivalLinks: rival.settings?.links ?? "off", rivalFilterRequests: rival.settings?.filterRequests };
  }
  const level = POOL_LEVELS.find((each) => entry === `ai:${each}`);
  return { ...base, rivals: null, ...(level ? { difficulty: level } : {}), opponent: entry };
}

export const playJob = (config: LiteConfig, rewards: RewardWeights, job: BattleJob): BattleResult =>
  playBattle(config, rewards, job.brains, job.mapSeed, job.seed, job.rivals);

/** Self-play (#474): red's copy of the networks, taken afresh every `selfEvery` generations (or when the slots change). */
function rivalsOf(population: Population): Float32Array[] | null {
  const { config, slots, generation } = population;
  if (config.opponent !== "self") {
    population.rivals = null;
    return null;
  }
  const stale =
    !population.rivals ||
    population.rivals.length !== slots.length ||
    population.rivals.some((params, index) => params.length !== slots[index]!.params.length) ||
    generation - population.rivalsAt >= Math.max(1, config.selfEvery);
  if (stale) {
    population.rivals = slots.map((slot) => Float32Array.from(slot.params));
    population.rivalsAt = generation;
  }
  return population.rivals;
}

/**
 * A generation's battles, before they're played (#469: so they can be shared between workers, one per core): each
 * pair's noise, and the jobs in order, pair 0 with +σε then −σε, pair 1… The settings are the ones at its start.
 */
export interface GenerationPlan {
  config: LiteConfig;
  rewards: RewardWeights;
  pairs: number;
  /** by pair, then slot (a slot that doesn't learn: zeros) */
  noise: Float32Array[][];
  jobs: BattleJob[];
  /** by slot: whether its network learns this generation (`config.train`; absent: all do) */
  learns?: boolean[];
}

/** By slot: whether its network learns (`config.train`, focus: the names listed; none listed, or none known: all). */
export function learningSlots(population: Pick<Population, "config" | "layout">): boolean[] {
  const names = population.layout.slotNames(population.config);
  const train = new Set<string>(population.config.train);
  const any = names.some((name) => train.has(name));
  return names.map((name) => !any || train.has(name));
}

export function planGeneration(population: Population, pool?: PoolRivals): GenerationPlan {
  const { config, rewards, slots, random } = population;
  const rivals = rivalsOf(population);
  // a pool's: each pair plays one of its opponents, in turn (shifted a step each generation)
  const opponents = config.opponent === "pool" ? poolOf(config, pool) : null;
  const pairs = Math.max(1, Math.floor(config.population / 2));
  const against = opponents ? pairOpponents(opponents, pairs, population.generation, config.poolFocus ? population.poolRecord : null, random) : null;
  const learns = learningSlots(population);
  const noise: Float32Array[][] = [];
  const jobs: BattleJob[] = [];
  for (let pair = 0; pair < pairs; pair += 1) {
    const eps = slots.map((slot, index) => {
      const values = new Float32Array(slot.params.length);
      if (learns[index]) for (let i = 0; i < values.length; i += 1) values[i] = gaussian(random);
      return values;
    });
    noise.push(eps);
    const mapSeed = population.layout.mapFor(config, random);
    const seed = Math.floor(random() * 1_000_000);
    for (const sign of [1, -1]) {
      const brains = slots.map((slot, index) => {
        const params = new Float32Array(slot.params.length);
        const e = eps[index]!;
        for (let i = 0; i < params.length; i += 1) params[i] = slot.params[i]! + sign * config.sigma * e[i]!;
        return params;
      });
      if (against) jobs.push(poolJob(against[pair]!, { brains, mapSeed, seed }, pool));
      else jobs.push({ brains, mapSeed, seed, ...(rivals ? { rivals } : {}), ...(config.opponent === "sentinel" ? { rivalScript: "sentinel" as const } : {}) });
    }
  }
  return { config, rewards, pairs, noise, jobs, learns };
}

/**
 * The plan's battles played (`results[k]` for `plan.jobs[k]`): every unit's network moves along its own noise,
 * weighted by the ranks of its own rewards (Adam); the commander's along its own, by its reward. Returns the battles'
 * mean reward per unit.
 */
export function applyGeneration(population: Population, plan: GenerationPlan, results: BattleResult[]): number {
  const { slots } = population;
  const { pairs, noise, config, jobs } = plan;
  const rewardsBySlot: number[][] = slots.map(() => []);
  let total = 0;
  let count = 0;
  for (const battle of results) {
    battle.rewards.forEach((reward, index) => {
      rewardsBySlot[index]?.push(reward);
      // the units' networks that played (#733: on Armata every unit is bought: a kind never bought played nothing)
      if (slots[index]?.kind === "commander" || (slots[index]?.kind === "reserve" && reward === 0)) return;
      total += reward;
      count += 1;
    });
  }
  recordPool(population.poolRecord, results, jobs);
  population.steps += 1;
  const t = population.steps;
  slots.forEach((slot, index) => {
    // focus: a network that doesn't learn this generation stays as it is (its Adam moments too)
    if (plan.learns && !plan.learns[index]) return;
    const size = slot.params.length;
    // a network that played nothing (a kind never bought): nothing to learn from
    const own = rewardsBySlot[index]!;
    if (own.every((reward) => reward === own[0])) return;
    const ranks = opponentRanks(own, jobs);
    const gradient = new Float32Array(size);
    for (let pair = 0; pair < pairs; pair += 1) {
      // antithetic: (rank of +ε − rank of −ε) · ε
      const weight = ranks[pair * 2]! - ranks[pair * 2 + 1]!;
      const e = noise[pair]![index]!;
      for (let i = 0; i < size; i += 1) gradient[i] = gradient[i]! + weight * e[i]!;
    }
    for (let i = 0; i < size; i += 1) {
      const g = gradient[i]! / (pairs * 2 * config.sigma) - DECAY * slot.params[i]!;
      slot.m[i] = BETA1 * slot.m[i]! + (1 - BETA1) * g;
      slot.v[i] = BETA2 * slot.v[i]! + (1 - BETA2) * g * g;
      const mHat = slot.m[i]! / (1 - BETA1 ** t);
      const vHat = slot.v[i]! / (1 - BETA2 ** t);
      slot.params[i] = slot.params[i]! + (config.learningRate * mHat) / (Math.sqrt(vHat) + 1e-8);
    }
  });
  population.generation += 1;
  return count ? total / count : 0;
}

/** A pool's record: the generation's training battles added to what's kept of the earlier ones. */
function recordPool(record: Map<string, OpponentWins>, results: BattleResult[], jobs: readonly BattleJob[]) {
  if (!jobs.some((job) => job.opponent)) return;
  for (const each of record.values()) {
    each.wins *= POOL_MEMORY;
    each.maps *= POOL_MEMORY;
  }
  for (const [entry, { wins, maps }] of Object.entries(againstOf(results, jobs))) {
    const each = record.get(entry) ?? { wins: 0, maps: 0 };
    record.set(entry, { wins: each.wins + wins, maps: each.maps + maps });
  }
}

/**
 * Who red is in the evaluation: its rules (null), blue's networks as they are now ("mirror"), or networks kept
 * before (a save's, fitted to these settings by `rivalsFrom`).
 */
export type EvaluationRivals = Float32Array[] | "mirror" | "sentinel" | "pool" | null;

/**
 * The evaluation's battles: the networks as they are now, on the evaluation maps (or the one training map), against
 * red's rules even under self-play (#474: a yardstick that doesn't move; against its own copy it would be even), or
 * against the networks chosen for it (`against`).
 */
export function evaluationJobs(
  population: Population,
  maps: readonly number[] = population.config.sameMap ? [population.config.mapSeed] : evalMapsOf(population.config.evalMaps),
  against: EvaluationRivals = null,
  pool?: PoolRivals,
): BattleJob[] {
  const brains = population.slots.map((slot) => Float32Array.from(slot.params));
  // a pool's: each of its fixed opponents on the maps (the saves it trains against are beaten soon: no yardstick)
  if (against === "pool") return evaluationPool(population.config, pool).flatMap((entry) => maps.map((mapSeed) => poolJob(entry, { brains, mapSeed, seed: mapSeed }, pool)));
  if (against === "sentinel") return maps.map((mapSeed) => ({ brains, mapSeed, seed: mapSeed, rivals: null, rivalScript: "sentinel" }));
  const rivals = against === "mirror" ? population.slots.map((slot) => Float32Array.from(slot.params)) : against;
  return maps.map((mapSeed) => ({ brains, mapSeed, seed: mapSeed, rivals }));
}

/**
 * Kept networks (a save's) as red's, in these settings' layout: the n-th of each kind where its size fits (as a
 * loaded save keeps them), a fresh one (seeded: the same every time) where none does. `fitted`: how many fit.
 */
export function rivalsFrom(config: LiteConfig, saved: SavedSlot[], layout: SlotLayout = TINY_LAYOUT): { rivals: Float32Array[]; fitted: number; of: number } {
  const slots = createSlots(config, seededRandom(474), saved, layout);
  const seen = new Map<SlotKind, number>();
  let fitted = 0;
  for (const slot of slots) {
    const nth = seen.get(slot.kind) ?? 0;
    seen.set(slot.kind, nth + 1);
    const kept = saved.filter((each) => each.kind === slot.kind)[nth];
    if (kept && upgradeParams(kept.params, config.hidden, layout.shapeOf(slot.kind))) fitted += 1;
  }
  return { rivals: slots.map((slot) => Float32Array.from(slot.params)), fitted, of: slots.length };
}

export type EvaluationStats = Omit<GenerationStats, "generation" | "meanReward" | "ms">;

export function summarizeEvaluation(population: Population, results: BattleResult[], jobs?: readonly BattleJob[]): EvaluationStats {
  const { slots } = population;
  const mean = (pick: (r: BattleResult) => number) => results.reduce((sum, r) => sum + pick(r), 0) / Math.max(1, results.length);
  const perSlot = slots.map((_, index) => mean((r) => r.rewards[index] ?? 0));
  // the units' networks that played (a kind never bought: none of its rewards)
  const units = perSlot.filter((reward, index) => slots[index]!.kind !== "commander" && (slots[index]!.kind !== "reserve" || reward !== 0));
  const commander = slots.findIndex((slot) => slot.kind === "commander");
  // #930: Armata's battles count by kind what the standoff judges (lite's own simulator's don't)
  const conduct = meanTally(results.map((r) => (r as BattleResult & { tally?: Partial<Record<ArmataKind, KindTally>> }).tally));
  return {
    evalReward: units.reduce((sum, value) => sum + value, 0) / Math.max(1, units.length),
    commanderReward: commander >= 0 ? perSlot[commander]! : 0,
    scoreBlue: mean((r) => r.score.blue),
    scoreRed: mean((r) => r.score.red),
    zonesBlue: mean((r) => r.zones.blue),
    zonesRed: mean((r) => r.zones.red),
    aliveBlue: mean((r) => r.alive.blue),
    aliveRed: mean((r) => r.alive.red),
    wins: results.filter((r) => won(r)).length,
    maps: results.length,
    ...(jobs?.some((job) => job.opponent) ? { against: againstOf(results, jobs) } : {}),
    slots: slots.map((slot, index) => ({ kind: slot.kind, reward: perSlot[index]! })),
    ...(Object.keys(conduct).length ? { conduct } : {}),
  };
}

/** Battles against a pool: the wins against each opponent (its entry). */
export function againstOf(results: BattleResult[], jobs: readonly BattleJob[]): Record<string, OpponentWins> {
  const tally: Record<string, OpponentWins> = {};
  results.forEach((result, index) => {
    const entry = jobs[index]?.opponent;
    if (!entry) return;
    const each = (tally[entry] ??= { wins: 0, maps: 0 });
    each.maps += 1;
    if (won(result)) each.wins += 1;
  });
  return tally;
}

/** Blue won a battle: it destroyed more than it lost; even, it held zones longer. */
export function won(r: BattleResult & { outcome?: "won" | "lost" | "draw" }): boolean {
  // #733: a battle of Armata's is judged as Armata judges it (its result, or the score at the cut-off)
  if (r.outcome) return r.outcome === "won";
  const destroyed = r.start.red - r.alive.red;
  const lost = r.start.blue - r.alive.blue;
  return destroyed !== lost ? destroyed > lost : r.score.blue > r.score.red;
}

export function evaluate(population: Population, maps?: readonly number[]): EvaluationStats {
  const { config, rewards } = population;
  return summarizeEvaluation(population, evaluationJobs(population, maps).map((job) => playJob(config, rewards, job)));
}

/** One generation, here: plays, updates every unit's network, judges (the page shares the battles between workers). */
export function runGeneration(population: Population, now: () => number = () => Date.now()): GenerationStats {
  const started = now();
  const plan = planGeneration(population);
  const meanReward = applyGeneration(
    population,
    plan,
    plan.jobs.map((job) => playJob(plan.config, plan.rewards, job)),
  );
  return { generation: population.generation, meanReward, ...evaluate(population), ms: now() - started };
}

/** An evaluation this share of its maps below the best one so far: `keepBest` goes back to the best networks. */
export const REVERT_DROP = 0.15;

/** The best evaluated networks so far, with their Adam moments (going back to them goes on from where they were). */
export interface Elite {
  /** what the evaluation was (its maps, opponents, settings): a different one starts the best over */
  key: string;
  generation: number;
  wins: number;
  maps: number;
  slots: { params: Float32Array; m: Float32Array; v: Float32Array }[];
}

const eliteOf = (population: Population, key: string, wins: number, maps: number): Elite => ({
  key,
  generation: population.generation,
  wins,
  maps,
  slots: population.slots.map((slot) => ({ params: Float32Array.from(slot.params), m: Float32Array.from(slot.m), v: Float32Array.from(slot.v) })),
});

/**
 * An evaluation against the best so far: at least as good, it's the best now; `REVERT_DROP` of the maps below it (and
 * `keepBest`), the networks go back to the best's. A different evaluation (`key`) or networks of another shape start
 * the best over.
 */
export function judgeElite(population: Population, elite: Elite | null, key: string, wins: number, maps: number): { elite: Elite; reverted: boolean } {
  const fits =
    elite?.key === key &&
    elite.slots.length === population.slots.length &&
    elite.slots.every((slot, index) => slot.params.length === population.slots[index]!.params.length);
  if (!elite || !fits || maps === 0 || wins / maps >= elite.wins / Math.max(1, elite.maps)) return { elite: eliteOf(population, key, wins, maps), reverted: false };
  // (a drop of REVERT_DROP exactly goes back too: 27 of 40 below 33 is 0.15, which 0.825 − 0.15 misses by a rounding)
  if (!population.config.keepBest || elite.wins / elite.maps - wins / maps < REVERT_DROP - 1e-9) return { elite, reverted: false };
  population.slots.forEach((slot, index) => {
    const best = elite.slots[index]!;
    slot.params.set(best.params);
    slot.m.set(best.m);
    slot.v.set(best.v);
  });
  return { elite, reverted: true };
}

/**
 * The best networks as a save keeps them (`LiteSave.best`): their evaluation and weights, not their Adam moments. Kept
 * the moment they're found, so a reload or a crash doesn't lose them (they lived in the lead alone, and went with it).
 */
export interface SavedBest {
  key: string;
  generation: number;
  wins: number;
  maps: number;
  slots: SavedSlot[];
}

export const savedBestOf = (elite: Elite, population: Pick<Population, "slots">): SavedBest => ({
  key: elite.key,
  generation: elite.generation,
  wins: elite.wins,
  maps: elite.maps,
  slots: elite.slots.map((slot, index) => ({ kind: population.slots[index]!.kind, params: Array.from(slot.params) })),
});

/**
 * The best a save kept, as the lead holds it (fresh Adam moments, as networks read back have); null: not these networks'
 * shape. #930: one kept before inputs were added at the end gets zero weights for them, as the save's networks do
 * (`createSlots`), so it plays as it did and stays the best to go back to.
 */
export function eliteFromSaved(population: Pick<Population, "slots"> & Partial<Pick<Population, "config" | "layout">>, best: SavedBest | null | undefined): Elite | null {
  if (!best || best.slots.length !== population.slots.length) return null;
  const { config, layout } = population;
  const params = best.slots.map((slot, index) => {
    const now = population.slots[index]!;
    if (slot.kind !== now.kind) return null;
    if (slot.params.length === now.params.length) return slot.params;
    if (!config || !layout || slot.params.length > now.params.length) return null;
    const upgraded = upgradeParams(slot.params, config.hidden, layout.shapeOf(slot.kind));
    return upgraded?.length === now.params.length ? upgraded : null;
  });
  if (params.some((each) => each === null)) return null;
  return {
    key: best.key,
    generation: best.generation,
    wins: best.wins,
    maps: best.maps,
    slots: params.map((each) => ({ params: Float32Array.from(each!), m: new Float32Array(each!.length), v: new Float32Array(each!.length) })),
  };
}

export const saveSlots = (slots: Slot[]): SavedSlot[] => slots.map((slot) => ({ kind: slot.kind, params: Array.from(slot.params) }));

