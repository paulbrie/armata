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
  // #733: only ground units take a zone; helicopters near it (/ 5), apart (added at the end)
  ...Array.from({ length: ZONES }, (_, zone) => `zone ${zone + 1} helicopters near`),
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

/** how sharp the army's shares are on the buying scores (tanh'd, −1…1): e^(2·3) = 400 between the most and least wanted */
const MIX_SHARPNESS = 3;

/** The army the commander wants: a share per kind, the softmax of its buying scores. */
export function armyShares(out: ArrayLike<number>): number[] {
  const scores = KINDS.map((_, k) => MIX_SHARPNESS * out[BUY_BASE + k]!);
  const top = Math.max(...scores);
  const exps = scores.map((score) => Math.exp(score - top));
  const sum = exps.reduce((total, value) => total + value, 0);
  return exps.map((value) => value / sum);
}

/**
 * "spend" above 0: the kind it can buy now that's furthest below its share of the army it wants (`armyShares`,
 * counting `have`: its units by kind, those on the way too), as the Lab's tiny nets buy (#416: a single most-wanted
 * kind made an army of one kind); else nothing (it saves). Without `have`: the kind it scores highest.
 */
export function purchaseOf(out: ArrayLike<number>, canBuy: (kind: UnitKind) => boolean, have?: readonly number[]): UnitKind | null {
  if (out[BUY_BASE + KINDS.length]! <= 0) return null;
  const shares = armyShares(out);
  const counts = have ?? KINDS.map(() => 0);
  const after = counts.reduce((sum, count) => sum + count, 0) + 1;
  let best: UnitKind | null = null;
  let bestGap = -Infinity;
  KINDS.forEach((kind, k) => {
    if (!canBuy(kind)) return;
    const gap = shares[k]! * after - counts[k]!;
    if (gap > bestGap || (gap === bestGap && best !== null && shares[k]! > shares[KINDS.indexOf(best)]!)) {
      best = kind;
      bestGap = gap;
    }
  });
  return best;
}
