import type { SimSettings } from "@/schemas/armata/sim";

/**
 * A map's name in the caches (the command line's files, the browser's maps): its seed, size and type, and the
 * built-in AI's difficulty unless easy (a battle made without one is easy: the caches' older files are those).
 */
export const mapKey = (settings: SimSettings) =>
  `seed-${settings.map?.seed ?? "default"}-${settings.map?.size ?? "small"}-${settings.map?.type ?? "mixed"}` +
  (settings.difficulty && settings.difficulty !== "easy" ? `-${settings.difficulty}` : "");
