import { TEAM_INPUTS } from "./links";
import { ARMIES } from "@/schemas/entities/tnn";
import type { NetShape } from "../brain";
import { ARMATA_KINDS, COUNTERS, THREATS, type ArmataKind, type Threat } from "./kinds";

/**
 * #733, the commander's network on Armata's battle: one for the side, every `COMMAND_EVERY_S`. It sees the match as
 * its side's view gives it (credits, the objectives, its army by kind, the enemy it has identified by threat, aircraft
 * apart) and says, for each kind, which of the three zones (Armata's objectives nearest its entry, right to left as it
 * faces the enemy) and how to fight there (the stance, −1 survival … +1 attack), and what to buy: the army its
 * buying scores ask for, or (`counter` above 0) the answer to the most valuable threat it has identified (`COUNTERS`:
 * air defence against helicopters and aircraft…). The network learns when to counter; the table says what with. And
 * whether to resell its least useful unit (`resell`: a loiterer in a quiet zone, air defence with nothing flying).
 */

/** Armata's objectives a commander plays with: the three nearest its entry */
export const ZONES = 3;
/**
 * The three zones' names, in their order (by `across`, `frame.ts`). Armata's y points north, so `across` points to a
 * side's left: the first zone is the one on its right (#945, the owner saw "go: left zone" units drive to the right on
 * armata.game; until then they were named the other way round, as if y pointed down). Only the words: the order, what
 * the networks learnt, is as it was.
 */
export const ZONE_NAMES = ["right", "middle", "left"] as const;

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
  // what of ours is near each zone: units that fight for it (tanks, squads, IFVs) and support (air defence, supply,
  // artillery), so a zone taken by support alone is seen as such (added at the end: kept networks read them as 0)
  ...Array.from({ length: ZONES }, (_, zone) => [`zone ${zone + 1} fighting near`, `zone ${zone + 1} support near`] as const).flat(),
  // East's army as we've seen it against ours, by class: its units identified in the last `SEEN_FORGET_S` (the fog's:
  // only what our units saw; one out of sight that long is forgotten, destroyed or not) less ours of that class (/ 5),
  // so 12 tanks met two or three at a time show as 12 (the Sentinel's, while it showed 2 at a time); at the end
  ...THREATS.map((threat) => `${threat}: theirs seen lately − ours` as const),
  // where East's armour is: its tanks identified within `ARMOUR_NEAR_M` of each zone in the last `ARMOUR_SEEN_S` (the
  // fog's, at the place each was last seen; / 5), so tanks can be sent against tanks and IFVs kept from them (the
  // Sentinel's T-90s fought at the middle while ours sat on a quiet zone); at the end
  ...Array.from({ length: ZONES }, (_, zone) => `zone ${zone + 1} East's armour near` as const),
  // #945: the army it plays (1 for its own, 0 for the others): each has its own machines, ranges and prices; at the end
  ...ARMIES.map((army) => `army: ${army}` as const),
  // #945: the share of the map's zones held, ours and East's (more than half wins: Armata's majority); at the end
  "zones ours",
  "zones theirs",
  ...TEAM_INPUTS,
] as const;

/**
 * #945, the moving front: the commander's three zones. On a map of three, they are (as before). On a bigger one (5, 7),
 * the three nearest its entry it doesn't hold yet, so taking one moves the front on toward East's (with a zone of ours
 * behind it kept by its garrison); with fewer than three left to take, those and the nearest-to-the-front of its own.
 */
export function frontZones<T extends { id: string; fromHome: number; owner: "us" | "them" | null }>(objectives: readonly T[]): T[] {
  const byHome = [...objectives].sort((a, b) => a.fromHome - b.fromHome || a.id.localeCompare(b.id));
  if (byHome.length <= ZONES) return byHome;
  const toTake = byHome.filter((objective) => objective.owner !== "us");
  if (toTake.length >= ZONES) return toTake.slice(0, ZONES);
  const held = byHome.filter((objective) => objective.owner === "us");
  return [...toTake, ...held.slice(held.length - (ZONES - toTake.length))];
}

/** an enemy out of sight this long is forgotten from East's army as seen (destroyed or gone: the fog can't tell) */
export const SEEN_FORGET_S = 180;
/** East's armour "near" a zone: within this of its centre (tanks fight from 700 m) */
export const ARMOUR_NEAR_M = 500;
/** and seen there this recently (a tank moves on) */
export const ARMOUR_SEEN_S = 60;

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

/** A kind's order: the zone (an index among `ZONES`: its highest-scored) and the stance; #733: each zone's share of its units. */
export interface KindOrder {
  zone: number;
  stance: number;
  /** each zone's share of the kind's units (the map's zones; summing to 1), when the kind is split across zones */
  shares?: number[];
}

/** how sharp a kind's zone shares are on its zone scores (tanh'd, −1…1): e^(2·3) = 400 between the most and least wanted */
export const ZONE_SHARPNESS = 3;

/** Before its first word: the middle zone, balanced. */
export const DEFAULT_KIND_ORDER: KindOrder = { zone: 1, stance: 0 };

/** Each kind's order from the outputs: its highest-scored zone among those the map has, and its stance. */
export function kindOrdersOf(out: ArrayLike<number>, zones: number): KindOrder[] {
  return ARMATA_KINDS.map((_, k) => {
    const base = k * (ZONES + 1);
    const count = Math.max(1, Math.min(zones, ZONES));
    let zone = 0;
    for (let z = 1; z < count; z += 1) if (out[base + z]! > out[base + zone]!) zone = z;
    // the shares: the softmax of its zone scores (#733: a kind split across zones by them, when the settings say so)
    const scores = Array.from({ length: count }, (_, z) => ZONE_SHARPNESS * out[base + z]!);
    const top = Math.max(...scores);
    const exps = scores.map((score) => Math.exp(score - top));
    const sum = exps.reduce((total, value) => total + value, 0);
    return { zone, stance: Math.max(-1, Math.min(1, out[base + ZONES]!)), shares: exps.map((value) => value / sum) };
  });
}

/**
 * #733, a kind's units split across the zones by its shares: how many to each (largest remainder: at least one to its
 * highest-scored zone), each unit keeping the zone it had while that zone still wants units, the others (new, or moved
 * off a zone that wants fewer) filling the zones short of their count, lowest id first. Units by id; deterministic.
 */
export function splitZones(units: readonly number[], shares: readonly number[], had: ReadonlyMap<number, number>): Map<number, number> {
  const n = units.length;
  const out = new Map<number, number>();
  if (!n || !shares.length) return out;
  const raw = shares.map((share) => share * n);
  const counts = raw.map(Math.floor);
  let left = n - counts.reduce((sum, count) => sum + count, 0);
  const order = raw.map((value, z) => ({ z, rest: value - Math.floor(value) })).sort((a, b) => b.rest - a.rest || a.z - b.z);
  for (let i = 0; left > 0; i += 1, left -= 1) counts[order[i % order.length]!.z]! += 1;
  const room = counts.slice();
  const sorted = [...units].sort((a, b) => a - b);
  // first those who stay where they were (while their zone has room)
  for (const id of sorted) {
    const zone = had.get(id);
    if (zone !== undefined && zone < room.length && room[zone]! > 0) {
      out.set(id, zone);
      room[zone]! -= 1;
    }
  }
  // then the others, to the zones still short (the most short first)
  for (const id of sorted) {
    if (out.has(id)) continue;
    let best = 0;
    for (let z = 1; z < room.length; z += 1) if (room[z]! > room[best]!) best = z;
    out.set(id, best);
    room[best]! -= 1;
  }
  return out;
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
 * worth by threat) that it can buy now; else (or when there's none to answer) the kind furthest below its share of the
 * army it wants (`armyShares`, counting `have`: its units by kind, those on the way too), as the Lab's tiny nets buy
 * (#416: a single most-wanted kind made an army of one kind). Given `offered` (the kinds it could buy at all, credits
 * aside), that kind among them, and it saves for it while it can't pay (the cheapest kind bought whenever its price
 * came in: 18 supply trucks and one tank against the Sentinel's 11); `force` (credits past `SPEND_ANYWAY`): the
 * furthest below its share it can pay. Without `offered`: among those it can buy now. "spend" at 0 or below: nothing
 * (it saves).
 */
export function purchaseOf(
  out: ArrayLike<number>,
  canBuy: (kind: ArmataKind) => boolean,
  have?: readonly number[],
  threats?: Partial<Record<Threat, number>>,
  /** buy whatever "spend" says (#733: credits past `SPEND_ANYWAY` do nothing kept) */
  force = false,
  /** the kinds it could buy at all, credits aside (offered, room in the army): the one it wants most is saved for */
  offered?: (kind: ArmataKind) => boolean,
): Purchase | null {
  if (out[SPEND_OUT]! <= 0 && !force) return null;
  if (out[COUNTER_OUT]! > COUNTER_ABOVE && threats) {
    const worst = THREATS.filter((threat) => (threats[threat] ?? 0) > 0 && canBuy(COUNTERS[threat])).sort((a, b) => threats[b]! - threats[a]! || THREATS.indexOf(a) - THREATS.indexOf(b))[0];
    if (worst) return { kind: COUNTERS[worst], counters: worst };
  }
  const shares = armyShares(out);
  const counts = have ?? ARMATA_KINDS.map(() => 0);
  const after = counts.reduce((sum, count) => sum + count, 0) + 1;
  /** the kind furthest below its share among those `eligible` */
  const furthest = (eligible: (kind: ArmataKind) => boolean): ArmataKind | null => {
    let best: ArmataKind | null = null;
    let bestGap = -Infinity;
    ARMATA_KINDS.forEach((kind, k) => {
      if (!eligible(kind)) return;
      const gap = shares[k]! * after - counts[k]!;
      if (gap > bestGap || (gap === bestGap && best !== null && shares[k]! > shares[ARMATA_KINDS.indexOf(best)]!)) {
        best = kind;
        bestGap = gap;
      }
    });
    return best;
  };
  if (offered) {
    const wanted = furthest(offered);
    if (wanted && canBuy(wanted)) return { kind: wanted, counters: null };
    // saving for it (past SPEND_ANYWAY: the next it can pay)
    if (!force) return null;
  }
  const best = furthest(canBuy);
  return best ? { kind: best, counters: null } : null;
}
