import type { SimSettings } from "@/schemas/armata/sim";

/**
 * A map's name in the caches (the command line's files, the browser's maps): its seed, size and type, and the
 * built-in AI's difficulty unless easy (a battle made without one is easy: the caches' older files are those).
 */
export const mapKey = (settings: SimSettings) =>
  `seed-${settings.map?.seed ?? "default"}-${settings.map?.size ?? "small"}-${settings.map?.type ?? "mixed"}` +
  (settings.difficulty && settings.difficulty !== "easy" ? `-${settings.difficulty}` : "") +
  // #945: the sides' armies when not Armata's own (blue US, red Eastern: the caches' maps until then; #967 Russia since
  // armata.game's api 3 build, whose maps are in a cache of their own anyway: the cache is per build)
  (settings.factions?.blue && settings.factions.blue !== "us" ? `-blue-${settings.factions.blue}` : "") +
  (settings.factions?.red && !["eastern", "russia"].includes(settings.factions.red) ? `-red-${settings.factions.red}` : "");

/** A duel's map (#416: no built-in AI, both sides ours): the map's name and "-duel" (no difficulty: no AI plays). */
export const duelMapKey = (settings: SimSettings) => `${mapKey({ ...settings, difficulty: undefined })}-duel`;

/**
 * A training's game against a rival network (#416): the map's seed and the side we play, "101@blue"; a plain seed is a
 * game against the built-in AI.
 */
export const DUEL_SIDES = ["blue", "red"] as const;
export const duelGame = (seed: string, side: (typeof DUEL_SIDES)[number]) => `${seed}@${side}`;
export function gameOf(seed: string): { seed: string; side: string | null } {
  const at = seed.indexOf("@");
  return at < 0 ? { seed, side: null } : { seed: seed.slice(0, at), side: seed.slice(at + 1) };
}
/**
 * A training's maps with a rival: each map against the built-in AI (`aiWeight` times: that much likelier to be drawn)
 * and a duel on each side.
 */
export const withDuels = (seeds: readonly string[], aiWeight = 1) =>
  seeds.flatMap((seed) => [...Array.from({ length: aiWeight }, () => seed), ...DUEL_SIDES.map((side) => duelGame(seed, side))]);
