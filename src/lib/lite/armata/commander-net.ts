import type { NetShape } from "../brain";
import { KINDS, type UnitKind } from "../units";

/**
 * #733, the commander's network on Armata's battle: one for the side, every `COMMAND_EVERY_S`. It sees the match as
 * its side's view gives it (credits, the objectives, its army and the enemy's it has identified, by lite's kinds)
 * and says, for each kind, which of the three zones (Armata's objectives nearest its entry, left to right as it
 * faces the enemy) and how to fight there (the stance, −1 survival … +1 attack), and what to buy.
 */

/** Armata's objectives a commander plays with: the three nearest its entry */
export const ZONES = 3;
export const ZONE_NAMES = ["left", "middle", "right"] as const;

const zoneFeatures = (zone: number) => [`zone ${zone + 1}`, `zone ${zone + 1} owner`, `zone ${zone + 1} taking`, `zone ${zone + 1} ours near`, `zone ${zone + 1} enemies near`, `zone ${zone + 1} across`, `zone ${zone + 1} ahead`];

export const COMMANDER_FEATURES = [
  "bias",
  "time",
  "preparation",
  "credits",
  "income",
  "army of the cap",
  "on the way",
  ...Array.from({ length: ZONES }, (_, zone) => zoneFeatures(zone)).flat(),
  ...KINDS.map((kind) => `ours: ${kind}`),
  ...KINDS.map((kind) => `theirs: ${kind}`),
  "contacts",
  "destroyed",
  "lost",
  "score",
] as const;

export const COMMANDER_OUTPUT_NAMES = [
  ...KINDS.flatMap((kind) => [...Array.from({ length: ZONES }, (_, zone) => `${kind} → ${ZONE_NAMES[zone]}`), `${kind} stance`]),
  ...KINDS.map((kind) => `buy ${kind}`),
  "spend",
] as const;

export const ARMATA_COMMANDER_NET: NetShape = { inputs: COMMANDER_FEATURES.length, outputs: COMMANDER_OUTPUT_NAMES.length };

export const COMMAND_EVERY_S = 5;
/** a zone's "near": units this close to its centre */
export const ZONE_NEAR_M = 200;

/** A kind's order: the zone (an index among `ZONES`) and the stance. */
export interface KindOrder {
  zone: number;
  stance: number;
}

/** Before its first word: the middle zone, balanced. */
export const DEFAULT_KIND_ORDER: KindOrder = { zone: 1, stance: 0 };

/** Each kind's order from the outputs: its highest-scored zone among those the map has, and its stance. */
export function kindOrdersOf(out: ArrayLike<number>, zones: number): KindOrder[] {
  return KINDS.map((_, k) => {
    const base = k * (ZONES + 1);
    let zone = 0;
    for (let z = 1; z < Math.min(zones, ZONES); z += 1) if (out[base + z]! > out[base + zone]!) zone = z;
    return { zone, stance: Math.max(-1, Math.min(1, out[base + ZONES]!)) };
  });
}

const BUY_BASE = KINDS.length * (ZONES + 1);

/** "spend" above 0: the kind it scores highest among those it can buy now; else nothing (it saves). */
export function purchaseOf(out: ArrayLike<number>, canBuy: (kind: UnitKind) => boolean): UnitKind | null {
  if (out[BUY_BASE + KINDS.length]! <= 0) return null;
  let best: UnitKind | null = null;
  let bestScore = -Infinity;
  KINDS.forEach((kind, k) => {
    const score = out[BUY_BASE + k]!;
    if (score > bestScore && canBuy(kind)) {
      best = kind;
      bestScore = score;
    }
  });
  return best;
}
