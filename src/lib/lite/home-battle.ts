import type { LiteSave } from "@/schemas/entities/lite";
import { ARMATA_LAYOUT } from "./armata/trainer";
import { DEFAULT_CONFIG, DEFAULT_REWARDS } from "./defaults";
import { seededRandom } from "./map";
import type { RewardWeights } from "./sim";
import { createSlots, rivalsFrom, type BattleJob, type LiteConfig } from "./trainer";

/**
 * #733, the home page's battle: two saves shown there fight on Lite Sim in the visitor's browser (Armata's battles
 * distilled: no Armata engine to load), or one against Lite Sim's East when there's a single one (or East is asked
 * to be the AI). Pure: which networks play which side, on which map, with which settings.
 */

/** The maps it plays (each made once by the server, public: `/api/public/maps/:seed`). */
export const HOME_MAP_SEEDS = [101, 102, 103, 105, 106, 107, 108] as const;
/** seconds of fighting a battle lasts */
export const HOME_DURATION_S = 600;

export type HomeMapSize = LiteConfig["mapSize"];

export interface HomeSetup {
  config: LiteConfig;
  rewards: RewardWeights;
  job: BattleJob;
  /** red played by networks (a duel's map), or by Lite Sim's East */
  duel: boolean;
}

/**
 * The battle: West plays `west`'s networks (none: fresh ones), East `east`'s (a duel; none: Lite Sim's East), fitted
 * to West's settings (a save of another size is padded, as the training's East is), on `mapSeed`.
 */
export function homeSetup(west: LiteSave | null, east: LiteSave | null, mapSeed: number, mapSize: HomeMapSize): HomeSetup {
  const config: LiteConfig = {
    ...DEFAULT_CONFIG,
    ...(west?.config ?? {}),
    sim: "lite",
    mapSize,
    duration: HOME_DURATION_S,
    difficulty: "medium",
    funding: "equal",
  };
  const brains = createSlots(config, seededRandom(mapSeed), west?.slots, ARMATA_LAYOUT).map((slot) => Float32Array.from(slot.params));
  const rivals = east ? rivalsFrom(config, east.slots, ARMATA_LAYOUT).rivals : null;
  // each save plays its kinds to the zones as it was trained to (one zone, or split)
  const rivalSplit = east ? east.config.zones === "split" : undefined;
  return { config, rewards: west?.rewards ?? DEFAULT_REWARDS, job: { brains, mapSeed, seed: mapSeed, rivals, ...(rivalSplit !== undefined ? { rivalSplit } : {}) }, duel: rivals !== null };
}

/** A map to play, at random. */
export const homeMapSeed = (random: () => number) => HOME_MAP_SEEDS[Math.min(HOME_MAP_SEEDS.length - 1, Math.floor(random() * HOME_MAP_SEEDS.length))]!;
