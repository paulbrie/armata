import { createBrainRunner, initParams, paramCount } from "./brain";
import { gaussian, seededRandom } from "./map";
import { scriptedAction } from "./scripted";
import { createWorld, result, step, type Action, type BattleResult, type RewardWeights } from "./sim";
import { rosterKinds, type Roster, type UnitKind } from "./units";

/**
 * #469, the lite trainer: evolution strategies, one network per blue unit. A generation plays `population` battles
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
  opponent: "scripted" | "none";
  /** train on one map (`mapSeed`) instead of a new one per pair */
  sameMap: boolean;
  mapSeed: number;
}

export { DEFAULT_CONFIG } from "./defaults";

/** The maps a generation is judged on when training goes over many. */
export const EVAL_MAPS = [101, 102, 103] as const;

export interface Slot {
  kind: UnitKind;
  params: Float32Array;
  m: Float32Array;
  v: Float32Array;
}

export interface Population {
  config: LiteConfig;
  rewards: RewardWeights;
  slots: Slot[];
  generation: number;
  /** Adam's step count */
  steps: number;
  random: () => number;
}

export interface SlotStats {
  kind: UnitKind;
  /** its reward on the evaluation maps (mean) */
  reward: number;
}

export interface GenerationStats {
  generation: number;
  /** the battles' mean reward per unit */
  meanReward: number;
  /** the evaluation, as the networks are now (means over its maps) */
  evalReward: number;
  scoreBlue: number;
  scoreRed: number;
  zonesBlue: number;
  zonesRed: number;
  aliveBlue: number;
  aliveRed: number;
  /** evaluation maps where blue held zones longer than red */
  wins: number;
  maps: number;
  slots: SlotStats[];
  /** milliseconds it took */
  ms: number;
}

export interface SavedSlot {
  kind: UnitKind;
  params: number[];
}

/**
 * The roster's networks: the n-th unit of a kind keeps the n-th saved network of that kind (so adding a tank keeps
 * every other unit's), the others start fresh; any of another size (hidden layer) starts fresh.
 */
export function createSlots(config: LiteConfig, random: () => number, saved?: SavedSlot[]): Slot[] {
  const size = paramCount(config.hidden);
  const seen = new Map<UnitKind, number>();
  return rosterKinds(config.blue).map((kind) => {
    const nth = seen.get(kind) ?? 0;
    seen.set(kind, nth + 1);
    const kept = saved?.filter((slot) => slot.kind === kind)[nth];
    const params = kept && kept.params.length === size ? Float32Array.from(kept.params) : initParams(config.hidden, random);
    return { kind, params, m: new Float32Array(size), v: new Float32Array(size) };
  });
}

export function createPopulation(config: LiteConfig, rewards: RewardWeights, options: { seed?: number; saved?: SavedSlot[]; generation?: number } = {}): Population {
  const random = seededRandom(options.seed ?? 1);
  return { config, rewards, slots: createSlots(config, random, options.saved), generation: options.generation ?? 0, steps: 0, random };
}

/** A battle's world and how to advance it: blue by `brains` (one per slot), red scripted (or absent). */
export function createMatch(config: LiteConfig, rewards: RewardWeights, brains: Float32Array[], mapSeed: number, seed = mapSeed) {
  const world = createWorld({ mapSeed, seed, duration: config.duration, blue: config.blue, red: config.opponent === "scripted" ? config.blue : null, rewards });
  const decide = createBrainRunner(config.hidden);
  const actions: Action[] = world.units.map(() => ({ mx: 0, mz: 0, ride: 0 }));
  return {
    world,
    advance(): void {
      for (const unit of world.units) {
        if (!unit.alive) continue;
        actions[unit.id] = unit.side === "blue" ? decide(world, unit, brains[unit.slot]!) : scriptedAction(world, unit);
      }
      step(world, actions);
    },
  };
}

export function playBattle(config: LiteConfig, rewards: RewardWeights, brains: Float32Array[], mapSeed: number, seed = mapSeed): BattleResult {
  const match = createMatch(config, rewards, brains, mapSeed, seed);
  while (!match.world.over) match.advance();
  return result(match.world);
}

/** Centred ranks in [-0.5, 0.5]: only the order of the rewards counts. */
export function centredRanks(values: number[]): number[] {
  const order = values.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const ranks = new Array<number>(values.length);
  const n = values.length;
  order.forEach(({ index }, rank) => {
    ranks[index] = n > 1 ? rank / (n - 1) - 0.5 : 0;
  });
  return ranks;
}

const BETA1 = 0.9;
const BETA2 = 0.999;
const DECAY = 0.002;

export function evaluate(population: Population, maps: readonly number[] = population.config.sameMap ? [population.config.mapSeed] : EVAL_MAPS) {
  const { config, rewards, slots } = population;
  const brains = slots.map((slot) => slot.params);
  const results = maps.map((map) => playBattle(config, rewards, brains, map));
  const mean = (pick: (r: BattleResult) => number) => results.reduce((sum, r) => sum + pick(r), 0) / results.length;
  const perSlot = slots.map((_, index) => mean((r) => r.rewards[index] ?? 0));
  return {
    evalReward: perSlot.reduce((sum, value) => sum + value, 0) / Math.max(1, perSlot.length),
    scoreBlue: mean((r) => r.score.blue),
    scoreRed: mean((r) => r.score.red),
    zonesBlue: mean((r) => r.zones.blue),
    zonesRed: mean((r) => r.zones.red),
    aliveBlue: mean((r) => r.alive.blue),
    aliveRed: mean((r) => r.alive.red),
    wins: results.filter((r) => r.score.blue > r.score.red).length,
    maps: results.length,
    slots: slots.map((slot, index) => ({ kind: slot.kind, reward: perSlot[index]! })),
  };
}

/** One generation: plays, updates every unit's network, judges. */
export function runGeneration(population: Population, now: () => number = () => Date.now()): GenerationStats {
  const started = now();
  const { config, rewards, slots, random } = population;
  const pairs = Math.max(1, Math.floor(config.population / 2));
  const size = slots[0]?.params.length ?? 0;
  const noise: Float32Array[][] = [];
  const rewardsBySlot: number[][] = slots.map(() => []);
  let total = 0;
  let count = 0;
  for (let pair = 0; pair < pairs; pair += 1) {
    const eps = slots.map(() => {
      const values = new Float32Array(size);
      for (let i = 0; i < size; i += 1) values[i] = gaussian(random);
      return values;
    });
    noise.push(eps);
    const mapSeed = config.sameMap ? config.mapSeed : 1000 + Math.floor(random() * 1_000_000);
    const battleSeed = Math.floor(random() * 1_000_000);
    for (const sign of [1, -1]) {
      const brains = slots.map((slot, index) => {
        const params = new Float32Array(size);
        const e = eps[index]!;
        for (let i = 0; i < size; i += 1) params[i] = slot.params[i]! + sign * config.sigma * e[i]!;
        return params;
      });
      const battle = playBattle(config, rewards, brains, mapSeed, battleSeed);
      battle.rewards.forEach((reward, index) => {
        rewardsBySlot[index]!.push(reward);
        total += reward;
        count += 1;
      });
    }
  }

  population.steps += 1;
  const t = population.steps;
  slots.forEach((slot, index) => {
    const ranks = centredRanks(rewardsBySlot[index]!);
    const gradient = new Float32Array(size);
    for (let pair = 0; pair < pairs; pair += 1) {
      // antithetic: (rank of +ε − rank of −ε) · ε
      const weight = ranks[pair * 2]! - ranks[pair * 2 + 1]!;
      const e = noise[pair]![index]!;
      for (let i = 0; i < size; i += 1) gradient[i]! += weight * e[i]!;
    }
    for (let i = 0; i < size; i += 1) {
      const g = gradient[i]! / (pairs * 2 * config.sigma) - DECAY * slot.params[i]!;
      slot.m[i] = BETA1 * slot.m[i]! + (1 - BETA1) * g;
      slot.v[i] = BETA2 * slot.v[i]! + (1 - BETA2) * g * g;
      const mHat = slot.m[i]! / (1 - BETA1 ** t);
      const vHat = slot.v[i]! / (1 - BETA2 ** t);
      slot.params[i]! += (config.learningRate * mHat) / (Math.sqrt(vHat) + 1e-8);
    }
  });

  population.generation += 1;
  return { generation: population.generation, meanReward: count ? total / count : 0, ...evaluate(population), ms: now() - started };
}

export const saveSlots = (slots: Slot[]): SavedSlot[] => slots.map((slot) => ({ kind: slot.kind, params: Array.from(slot.params) }));

