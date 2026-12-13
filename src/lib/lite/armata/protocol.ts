import type { BattleScene } from "@/lib/armata/sim/frames";
import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import type { RewardWeights } from "../sim";
import type { BattleJob, LiteConfig } from "../trainer";
import type { ArmataBattleResult } from "./match";
import type { WatchFrame } from "./watch";
import type { Army, MapSize } from "@/schemas/entities/tnn";

/**
 * #733, what /lite says to its Armata battle workers (public/lab/lite-worker.js, built from `battle-worker.ts` by
 * `npm run lab:build`: it bundles Armata's decoder) and what they answer. The lead hands out the training's battles
 * through a port per worker; the page starts each worker (`init`) and asks one for the battle it shows (`watch`).
 */

/** The map a job plays: its seed, against the built-in AI at a level, or a duel's (red by networks). */
export interface MapRef {
  seed: number;
  difficulty: LiteConfig["difficulty"];
  duel: boolean;
  /** #733: absent, small */
  size?: MapSize;
  /** #945: the army West plays; absent, US */
  army?: Army;
}

export const mapKeyOf = (map: MapRef) =>
  `${map.duel ? `${map.seed}:duel` : `${map.seed}:${map.difficulty}`}${map.size && map.size !== "small" ? `:${map.size}` : ""}${map.army && map.army !== "us" ? `:${map.army}` : ""}`;

/** A map's query on `/api/lab/maps/:seed` (a duel's, or the AI's level unless easy; its size unless small). */
export function mapQueryOf(map: MapRef): string {
  const params = new URLSearchParams();
  if (map.duel) params.set("duel", "1");
  else if (map.difficulty !== "easy") params.set("difficulty", map.difficulty);
  if (map.size && map.size !== "small") params.set("size", map.size);
  if (map.army && map.army !== "us") params.set("army", map.army);
  const query = params.toString();
  return query ? `?${query}` : "";
}

/** #945: the army West plays on a map, of the settings' (by its seed: the same map, the same army). */
export const armyOf = (config: Pick<LiteConfig, "armies">, mapSeed: number): Army => {
  const armies = config.armies?.length ? config.armies : (["us"] as const);
  return armies[Math.abs(Math.trunc(mapSeed)) % armies.length]!;
};

/**
 * #945: a map's size, of the settings' ("mixed": each seed its own, small, medium or large alike; by a hash of the
 * seed, not its remainder, so it doesn't follow the army, `armyOf`).
 */
const SIZES: readonly MapSize[] = ["small", "medium", "large"];
export const sizeOf = (config: Pick<LiteConfig, "mapSize">, mapSeed: number): MapSize => {
  if (config.mapSize !== "mixed") return config.mapSize;
  const hash = Math.imul(Math.abs(Math.trunc(mapSeed)) ^ 0x9e3779b9, 0x85ebca6b) >>> 0;
  return SIZES[(hash >>> 13) % SIZES.length]!;
};

/** The map a battle job plays: a duel's when red is networks or a script of ours (#772), of the settings' size and armies. */
export const mapOfJob = (config: Pick<LiteConfig, "difficulty" | "mapSize" | "armies">, job: Pick<BattleJob, "mapSeed" | "rivals" | "rivalScript" | "difficulty">): MapRef => {
  const army = armyOf(config, job.mapSeed);
  return {
    seed: job.mapSeed,
    // (a pool's Armata AI at its own level: the level is the map's)
    difficulty: job.difficulty ?? config.difficulty,
    duel: !!job.rivals || !!job.rivalScript,
    size: sizeOf(config, job.mapSeed),
    ...(army !== "us" ? { army } : {}),
  };
};

/** The maps a worker keeps at most (a few MB each, parsed again for every battle). */
export const MAPS_PER_WORKER = 12;

export type ToArmataWorker =
  /** load Armata's engine (from armata.game) and the decoder (`ready` or an `error` with id null when done) */
  | { type: "init" }
  /** the lead's end of a channel: the battles come (and go back) through it */
  | { type: "port"; port: MessagePort }
  /**
   * a battle to play (`jobs`: one): its map once per worker (`map`; later only its `mapKey`), `drop`: maps to forget
   */
  | { type: "play"; id: number; config: LiteConfig; rewards: RewardWeights; jobs: BattleJob[]; mapKey: string; map?: WasmMapSource; drop?: string[] }
  /** a battle to show: its frames as they're played, then its result */
  | { type: "watch"; id: number; config: LiteConfig; rewards: RewardWeights; job: BattleJob; map: WasmMapSource; mapKey: string }
  /** stop the battle shown */
  | { type: "unwatch"; id: number };

export type FromArmataWorker =
  | { type: "ready"; ms: number }
  | { type: "played"; id: number; results: ArmataBattleResult[]; memoryMB?: number }
  /** a training battle under way (#733: each core's progress on the Training card): seconds of fighting so far */
  | { type: "progress"; id: number; fightingS: number }
  /** the battle shown: its map once, then its frames as they're played */
  | { type: "scene"; id: number; scene: BattleScene }
  | { type: "frames"; id: number; frames: WatchFrame[] }
  | { type: "watched"; id: number; result: ArmataBattleResult }
  /** `id` null: the worker itself failed (its engine or its decoder) */
  | { type: "error"; id: number | null; message: string };
