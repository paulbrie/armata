import type { NetShape } from "../brain";
import { ARMATA_KINDS, COUNTERS, THREATS, type ArmataKind, type Threat } from "./kinds";

/**
 * #733, the commander's network on Armata's battle: one for the side, every `COMMAND_EVERY_S`. It sees the match as
 * its side's view gives it (credits, the objectives, its army by kind, the enemy it has identified by threat, aircraft
 * apart) and says, for each kind, which of the three zones (Armata's objectives nearest its entry, left to right as it
 * faces the enemy) and how to fight there (the stance, −1 survival … +1 attack), and what to buy: the army its
 * buying scores ask for, or (`counter` above 0) the answer to the most valuable threat it has identified (`COUNTERS`:
 * air defence against helicopters and aircraft…). The network learns when to counter; the table says what with. And
 * whether to resell its least useful unit (`resell`: a loiterer in a quiet zone, air defence with nothing flying).
 */

/** Armata's objectives a commander plays with: the three nearest its entry */
export const ZONES = 3;
export const ZONE_NAMES = ["left", "middle", "right"] as const;

const zoneFeatures = (zone: number) => [
  `zone ${zone + 1}`,
  `zone ${zone + 1} owner`,
  `zone ${zone + 1} taking`,
  `zone ${zone + 1} ours near`,
  `zone ${zone + 1} helicopters near`,
  `zone ${zone + 1} enemies near`,
  `zone ${zone + 1} across`,
  `zone ${zone + 1} ahead`,
];

export const COMMANDER_FEATURES = [
  "bias",
  "time",
  "preparation",
  "credits",
  "income",
  "army of the cap",
  "on the way",
  ...Array.from({ length: ZONES }, (_, zone) => zoneFeatures(zone)).flat(),
  ...ARMATA_KINDS.map((kind) => `ours: ${kind}`),
  // the enemy identified, by threat (counts / 5), and the worth of each (credits / 1,000)
  ...THREATS.map((threat) => `theirs: ${threat}`),
  ...THREATS.map((threat) => `theirs: ${threat} worth`),
  "contacts",
  "destroyed",
  "lost",
  "score",
  // its army's state: the share short of ammunition, the share hurt; what it could resell: units loitering in a quiet
  // zone of ours, air defence with nothing flying identified (counts / 5)
  "short of ammunition",
  "hurt",
  "loitering",
  "air defence idle",
] as const;

export const COMMANDER_OUTPUT_NAMES = [
  ...ARMATA_KINDS.flatMap((kind) => [...Array.from({ length: ZONES }, (_, zone) => `${kind} → ${ZONE_NAMES[zone]}`), `${kind} stance`]),
  ...ARMATA_KINDS.map((kind) => `buy ${kind}`),
  "spend",
  "counter",
  "resell",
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
  return ARMATA_KINDS.map((_, k) => {
    const base = k * (ZONES + 1);
    let zone = 0;
    for (let z = 1; z < Math.min(zones, ZONES); z += 1) if (out[base + z]! > out[base + zone]!) zone = z;
    return { zone, stance: Math.max(-1, Math.min(1, out[base + ZONES]!)) };
  });
}

export const BUY_BASE = ARMATA_KINDS.length * (ZONES + 1);
export const SPEND_OUT = BUY_BASE + ARMATA_KINDS.length;
export const COUNTER_OUT = SPEND_OUT + 1;
/**
 * "counter" above this: it buys the answer to the worst threat. Below 0, so it counters unless its network learnt not
 * to (#733: a network left to find it alone never did, and its Apaches flew into East's air defence)
 */
export const COUNTER_ABOVE = -0.5;
/** above 0.5: it resells (Armata's `refund`: the unit drives home for part of its price) its least useful unit */
export const RESELL_OUT = COUNTER_OUT + 1;

/**
 * Credits this many or more are spent whatever "spend" says (#733): in Armata credits kept do nothing, and a commander
 * that learned to buy nothing (no units, no losses: a reward of 0 beats a battle lost) stopped training altogether.
 */
export const SPEND_ANYWAY = 600;

/** how sharp the army's shares are on the buying scores (tanh'd, −1…1): e^(2·3) = 400 between the most and least wanted */
const MIX_SHARPNESS = 3;

/** The army the commander wants: a share per kind, the softmax of its buying scores. */
export function armyShares(out: ArrayLike<number>): number[] {
  const scores = ARMATA_KINDS.map((_, k) => MIX_SHARPNESS * out[BUY_BASE + k]!);
  const top = Math.max(...scores);
  const exps = scores.map((score) => Math.exp(score - top));
  const sum = exps.reduce((total, value) => total + value, 0);
  return exps.map((value) => value / sum);
}

/** What the commander buys now, and why: as its army's mix asks, or to counter a threat. */
export interface Purchase {
  kind: ArmataKind;
  /** the threat it answers (null: bought for the mix) */
  counters: Threat | null;
}

/**
 * "spend" above 0: with "counter" above 0, the answer to the most valuable threat it has identified (`threats`: their
 * worth by threat) that it can buy now; else (or when there's none to answer) the kind it can buy now that's furthest
 * below its share of the army it wants (`armyShares`, counting `have`: its units by kind, those on the way too), as
 * the Lab's tiny nets buy (#416: a single most-wanted kind made an army of one kind). "spend" at 0 or below: nothing
 * (it saves).
 */
export function purchaseOf(
  out: ArrayLike<number>,
  canBuy: (kind: ArmataKind) => boolean,
  have?: readonly number[],
  threats?: Partial<Record<Threat, number>>,
  /** buy whatever "spend" says (#733: credits past `SPEND_ANYWAY` do nothing kept) */
  force = false,
): Purchase | null {
  if (out[SPEND_OUT]! <= 0 && !force) return null;
  if (out[COUNTER_OUT]! > COUNTER_ABOVE && threats) {
    const worst = THREATS.filter((threat) => (threats[threat] ?? 0) > 0 && canBuy(COUNTERS[threat])).sort((a, b) => threats[b]! - threats[a]! || THREATS.indexOf(a) - THREATS.indexOf(b))[0];
    if (worst) return { kind: COUNTERS[worst], counters: worst };
  }
  const shares = armyShares(out);
  const counts = have ?? ARMATA_KINDS.map(() => 0);
  const after = counts.reduce((sum, count) => sum + count, 0) + 1;
  let best: ArmataKind | null = null;
  let bestGap = -Infinity;
  ARMATA_KINDS.forEach((kind, k) => {
    if (!canBuy(kind)) return;
    const gap = shares[k]! * after - counts[k]!;
    if (gap > bestGap || (gap === bestGap && best !== null && shares[k]! > shares[ARMATA_KINDS.indexOf(best)]!)) {
      best = kind;
      bestGap = gap;
    }
  });
  return best ? { kind: best, counters: null } : null;
}
