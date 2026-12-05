import type { CommanderOrder, Point } from "@/schemas/armata/orders";
import { distance, type BattleContext, type OwnSummary, type Situation } from "@/lib/armata/situation";
import { INPUT_VERSION, OBJECTIVE_SLOTS, objectiveSlots } from "@/lib/armata/tnn/features";

/**
 * What a tiny net's outputs mean, and the few lines that turn them into orders. The net decides *what*
 * (which objectives get how much of the army, attack-move or plain move, spend or save, what kind of unit and
 * how dear); this code decides *how* (which unit goes where, which exact variant, the wire orders). The same
 * code plays offline in training and online through the agent worker.
 */

/** The shop's categories, in output order: infantry, vehicles, recon, support, helicopters, aircraft. */
export const CATEGORIES = ["inf", "veh", "rec", "sup", "hel", "air"] as const;
export const MAX_BUYS = 3;

export interface OutputInfo {
  id: string;
  name: string;
  hint: string;
}

export const OUTPUTS: OutputInfo[] = [
  ...Array.from({ length: OBJECTIVE_SLOTS }, (_, slot) => ({
    id: `go${slot + 1}`,
    name: `go obj ${slot + 1}`,
    hint: `how much of the army objective ${slot + 1} gets (a softmax across the objectives)`,
  })),
  { id: "attack", name: "attack-move", hint: "above 0: units go by attack-move (fighting on the way); below: they just move" },
  { id: "spend", name: "spend", hint: "above 0: buy now; below: save the credits" },
  { id: "dear", name: "dear", hint: "where in a category's prices to buy: low the cheapest, high the dearest it can afford" },
  ...CATEGORIES.map((category) => ({
    id: `buy.${category}`,
    name: `buy ${category}`,
    hint: `the wish for ${category}: its share of the army (a softmax across the categories; version 1 networks: the highest affordable wins)`,
  })),
];

const sigmoid = (value: number) => 1 / (1 + Math.exp(-value));

export function softmax(values: number[]): number[] {
  const top = Math.max(...values);
  const exps = values.map((value) => Math.exp(value - top));
  const sum = exps.reduce((total, value) => total + value, 0);
  return exps.map((value) => value / sum);
}

/** Whole numbers that add up to `total`, as near these shares as can be (largest remainder). */
export function apportion(shares: number[], total: number): number[] {
  const raw = shares.map((share) => share * total);
  const counts = raw.map(Math.floor);
  let left = total - counts.reduce((sum, count) => sum + count, 0);
  const order = raw.map((value, index) => [value - Math.floor(value), index] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, index] of order) {
    if (left <= 0) break;
    counts[index]! += 1;
    left -= 1;
  }
  return counts;
}

interface Buy {
  variant: string;
  carrier: string | null;
  cost: number;
  category: string | null;
  name: string;
}

function catalogue(context: BattleContext, situation: Situation): Buy[] {
  if (situation.offered) {
    return situation.offered.map((offer) => {
      const unit = context.units[offer.kind];
      const carrier = offer.carrier ? context.units[offer.carrier] : undefined;
      return {
        variant: offer.kind,
        carrier: offer.carrier,
        cost: (unit?.cost ?? 0) + (carrier?.cost ?? 0),
        category: unit?.category ?? null,
        name: unit?.name ?? offer.kind,
      };
    });
  }
  return context.shop.map((item) => ({ variant: item.key, carrier: null, cost: item.cost, category: item.category, name: item.name }));
}

/** What the commander keeps between decisions: which objective slot each unit was sent to. */
export interface PolicyMemory {
  lastTick: number;
  assigned: Map<number, number>;
}

export const emptyPolicyMemory = (): PolicyMemory => ({ lastTick: -1, assigned: new Map() });

export interface PolicyResult {
  orders: CommanderOrder[];
  /** shares of the army per objective slot (the softmax of go1…) */
  shares: number[];
  /** one line per thing done, for the rationale */
  notes: string[];
}

/**
 * Version 2 (#416): the army the net wants, a share per category (the softmax of its wishes); each purchase goes to
 * the affordable category furthest below its share, counting the units fielded and on the way. (Version 1 gave every
 * purchase to the single most-wished category: in practice an army of the cheapest vehicle.)
 */
export function mixPick(target: readonly number[], have: readonly number[], affordable: (index: number) => boolean): number {
  const after = have.reduce((sum, count) => sum + count, 0) + 1;
  let best = -1;
  let bestGap = -Infinity;
  for (let index = 0; index < target.length; index++) {
    if (!affordable(index)) continue;
    const gap = target[index]! * after - have[index]!;
    if (best < 0 || gap > bestGap || (gap === bestGap && target[index]! > target[best]!)) {
      best = index;
      bestGap = gap;
    }
  }
  return best;
}

/** Turns the net's outputs into orders. `memory` is updated (who was sent where); `version`: the network's. */
export function act(
  context: BattleContext,
  situation: Situation,
  out: readonly number[],
  memory: PolicyMemory,
  version: number = INPUT_VERSION,
): PolicyResult {
  if (situation.tick < memory.lastTick) memory.assigned.clear(); // another battle
  memory.lastTick = situation.tick;
  const orders: CommanderOrder[] = [];
  const notes: string[] = [];
  const slots = objectiveSlots(situation);
  const goOut = out.slice(0, OBJECTIVE_SLOTS);
  const shares = slots.length ? softmax(goOut.slice(0, slots.length)) : [];
  const attack = out[OBJECTIVE_SLOTS]! > 0;
  const spend = out[OBJECTIVE_SLOTS + 1]! > 0;
  const dear = sigmoid(out[OBJECTIVE_SLOTS + 2]!);
  const wishes = out.slice(OBJECTIVE_SLOTS + 3, OBJECTIVE_SLOTS + 3 + CATEGORIES.length);
  if (situation.result || situation.phase === "finished") return { orders, shares, notes: ["The battle is over."] };

  const topSlot = shares.length ? shares.indexOf(Math.max(...shares)) : -1;
  const rally: Point = topSlot >= 0 ? slots[topSlot]!.at : (context.enemyHome ?? context.home);

  // --- buying ---
  const wallet = situation.wallet;
  if (wallet && spend) {
    let credits = wallet.credits;
    let fielded = (wallet.units ?? situation.own.length) + wallet.pending.length;
    const cap = wallet.cap ?? context.rules.maxUnits ?? Infinity;
    const shop = catalogue(context, situation).filter((item) => item.cost > 0);
    const bought: string[] = [];
    // the army by category: units fielded (inside a carrier too) and purchases on the way
    const categoryOf = (kind: string) => context.units[kind]?.category ?? null;
    const have = CATEGORIES.map(
      (category) =>
        situation.own.filter((unit) => unit.category === category).length +
        wallet.pending.filter((purchase) => categoryOf(purchase.kind) === category).length,
    );
    const target = softmax(wishes);
    for (let slot = 0; slot < MAX_BUYS && fielded < cap; slot++) {
      const affordable = (category: string) => shop.filter((item) => item.category === category && item.cost <= credits);
      let best = -1;
      if (version >= 2) best = mixPick(target, have, (index) => affordable(CATEGORIES[index]!).length > 0);
      else {
        for (let index = 0; index < CATEGORIES.length; index++) {
          if (!affordable(CATEGORIES[index]!).length) continue;
          if (best < 0 || wishes[index]! > wishes[best]!) best = index;
        }
      }
      if (best < 0) break;
      have[best]! += 1;
      const options = affordable(CATEGORIES[best]!).sort((a, b) => a.cost - b.cost || a.variant.localeCompare(b.variant));
      const pick = options[Math.min(options.length - 1, Math.floor(dear * options.length))]!;
      orders.push({ kind: "confirm_purchase", variant: pick.variant, carrier: pick.carrier, destination: rally });
      credits -= pick.cost;
      fielded += 1;
      bought.push(pick.name);
    }
    if (bought.length) notes.push(`buying ${bought.join(", ")}`);
  }

  // --- where the army goes (not in preparation: the units are still being placed) ---
  if (situation.phase !== "preparation" && slots.length) {
    const mobile = situation.own.filter((unit) => !unit.inside);
    const alive = new Set(mobile.map((unit) => unit.id));
    for (const id of [...memory.assigned.keys()]) if (!alive.has(id)) memory.assigned.delete(id);
    const want = apportion(shares, mobile.length);

    // keep the units already there (nearest first), release the rest
    const kept = new Map<number, number>();
    const free: OwnSummary[] = [];
    const bySlot = slots.map(() => [] as OwnSummary[]);
    for (const unit of mobile) {
      const slot = memory.assigned.get(unit.id);
      if (slot !== undefined && slot < slots.length) bySlot[slot]!.push(unit);
      else free.push(unit);
    }
    bySlot.forEach((units, slot) => {
      units.sort((a, b) => distance(a.at, slots[slot]!.at) - distance(b.at, slots[slot]!.at) || a.id - b.id);
      units.forEach((unit, index) => (index < want[slot]! ? kept.set(unit.id, slot) : free.push(unit)));
    });
    // fill each objective's gap with the nearest free units, the most wanted objective first
    const sent = slots.map(() => [] as number[]);
    const order = shares.map((share, slot) => [share, slot] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (const [, slot] of order) {
      let gap = want[slot]! - [...kept.values()].filter((value) => value === slot).length;
      free.sort((a, b) => distance(a.at, slots[slot]!.at) - distance(b.at, slots[slot]!.at) || a.id - b.id);
      while (gap > 0 && free.length) {
        const unit = free.shift()!;
        kept.set(unit.id, slot);
        sent[slot]!.push(unit.id);
        gap -= 1;
      }
    }
    // and anyone kept who stands idle away from its objective goes again
    for (const unit of mobile) {
      const slot = kept.get(unit.id);
      if (slot === undefined || sent[slot]!.includes(unit.id)) continue;
      if (unit.state === "idle" && !unit.order && distance(unit.at, slots[slot]!.at) > 60) sent[slot]!.push(unit.id);
    }
    memory.assigned = kept;
    sent.forEach((units, slot) => {
      if (!units.length) return;
      orders.push({ kind: attack ? "attack_move" : "move", units, goal: slots[slot]!.at });
      notes.push(`${units.length} to objective ${slot + 1} (${slots[slot]!.id})${attack ? " by attack-move" : ""}`);
    });
  }

  return { orders, shares, notes };
}
