import type { LiteSave } from "@/schemas/entities/lite";
import type { MapSize } from "@/schemas/entities/tnn";
import { ARMATA_LAYOUT } from "./armata/trainer";
import { DEFAULT_CONFIG, DEFAULT_REWARDS } from "./defaults";
import { seededRandom } from "./map";
import type { RewardWeights } from "./sim";
import { createSlots, rivalsFrom, type BattleJob, type LiteConfig } from "./trainer";

/**
 * #733, the home page's battle: two saves shown there fight on Armata's engine in the visitor's browser (#945: Lite Sim
 * is gone), or one against Armata's AI when there's a single one (or East is asked to be the AI). Pure: which networks
 * play which side, on which map, with which settings.
 */

/** The maps it plays (each made once by the server, public: `/api/public/maps/:seed`). */
export const HOME_MAP_SEEDS = [101, 102, 103, 105, 106, 107, 108] as const;
/**
 * #945: a battle plays until Armata ends it (a side's victory score, 1,000 points: holding most zones half an hour
 * wins; or every zone held), not cut at a length; this many seconds of fighting at most, should no side ever score.
 * Its worker plays ahead of the replay and the page keeps every frame (~7 KB each, a second of battle each): an hour
 * bounds what a visitor's tab holds
 */
export const HOME_STOP_AFTER_S = 3600;

export type HomeMapSize = MapSize;

export interface HomeSetup {
  config: LiteConfig;
  rewards: RewardWeights;
  job: BattleJob;
  /** red played by networks (a duel's map), or by Armata's AI */
  duel: boolean;
}

/**
 * The battle: West plays `west`'s networks (none: fresh ones), East `east`'s (a duel; none: Armata's AI), fitted
 * to West's settings (a save of another size is padded, as the training's East is), on `mapSeed`.
 */
export function homeSetup(west: LiteSave | null, east: LiteSave | null, mapSeed: number, mapSize: HomeMapSize): HomeSetup {
  const config: LiteConfig = {
    ...DEFAULT_CONFIG,
    ...(west?.config ?? {}),
    mapSize,
    // the length its networks trained on: they read the time against it (the battle itself isn't cut there)
    duration: west?.config.duration ?? DEFAULT_CONFIG.duration,
    difficulty: "medium",
    funding: "equal",
  };
  const brains = createSlots(config, seededRandom(mapSeed), west?.slots, ARMATA_LAYOUT).map((slot) => Float32Array.from(slot.params));
  const rivals = east ? rivalsFrom(config, east.slots, ARMATA_LAYOUT).rivals : null;
  // each save plays its kinds to the zones as it was trained to (one zone, or split)
  const rivalSplit = east ? east.config.zones === "split" : undefined;
  // #945: East's save plays its own experts and rule sets (built on Training's settings card), as West's does
  const rivalExperts = east && (east.config.experts?.length || east.config.ruleSets?.length) ? { experts: east.config.experts ?? [], ruleSets: east.config.ruleSets ?? [] } : undefined;
  return {
    config,
    rewards: west?.rewards ?? DEFAULT_REWARDS,
    job: { brains, mapSeed, seed: mapSeed, rivals, stopAfterS: HOME_STOP_AFTER_S, ...(rivalSplit !== undefined ? { rivalSplit, rivalLinks: east?.config.links, rivalFilterRequests: east?.config.filterRequests } : {}), ...(rivalExperts ? { rivalExperts } : {}) },
    duel: rivals !== null,
  };
}

/** A map to play, at random. */
export const homeMapSeed = (random: () => number) => HOME_MAP_SEEDS[Math.min(HOME_MAP_SEEDS.length - 1, Math.floor(random() * HOME_MAP_SEEDS.length))]!;

/**
 * #945: the brand-new maps the battle plays when the visitor asks for one each battle ("New map each battle", on by
 * default): seeds from `first`, `count` of them. A bounded pool, not any seed: anyone may ask, and the server makes and
 * keeps each map it's asked for (a few MB each, of each size).
 */
export const HOME_FRESH_SEEDS = { first: 1001, count: 100 } as const;

/** A brand-new map to play, at random from the pool. */
export const homeFreshSeed = (random: () => number) => HOME_FRESH_SEEDS.first + Math.min(HOME_FRESH_SEEDS.count - 1, Math.floor(random() * HOME_FRESH_SEEDS.count));

/** One of the maps the home page's battle may play: its own (`HOME_MAP_SEEDS`) or one of the brand-new ones. */
export const isHomeMapSeed = (seed: number): boolean =>
  (HOME_MAP_SEEDS as readonly number[]).includes(seed) || (Number.isInteger(seed) && seed >= HOME_FRESH_SEEDS.first && seed < HOME_FRESH_SEEDS.first + HOME_FRESH_SEEDS.count);
