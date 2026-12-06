import { distance, type BattleContext, type Holder, type Situation } from "@/lib/armata/situation";

/**
 * What a tiny net sees: the commander's `Situation` boiled down to a fixed list of numbers, each about −1 … 1.
 * The order is the weights' order, so **a new input goes at the end** (and a network saved before it can't
 * use it: `INPUT_VERSION` is stored with each network, and a network of a version not in `NETWORK_VERSIONS` is
 * refused). The version also says how the outputs are read (policy.ts): 1, the single most-wished category buys
 * everything; 2 (#416), the category outputs are the army mix to keep; 3 (#416), two more outputs (`focus`,
 * `group`: how the army goes to the objectives), so a version 1 or 2 network has two outputs fewer (it is widened
 * with zeros to train on: it plays as it did until the training moves them, commander.ts `widenWeights`); 4 (#416),
 * the same outputs, but `dear` names a price in the category's whole list and the credits wait until it is
 * affordable (before, it chose among what was affordable now: with the income trickling in, the cheapest vehicle).
 *
 * Objectives are the map's objectives sorted by distance from our entry (nearest first), in `OBJECTIVE_SLOTS`
 * slots: a map with fewer leaves the rest at 0, one with more shows the nearest ones.
 */

export const OBJECTIVE_SLOTS = 3;
/** units this close to an objective count as being at it */
export const NEAR_M = 200;
/** The version new networks are trained and kept with. */
export const INPUT_VERSION = 4;
/**
 * The versions this code can still play (same inputs; they read the outputs differently, 3 and 4 have two more). 5
 * (#416, policy5.ts) has outputs of its own: the playbook's knobs. A training is of 3, 4 or 5 (`TRAINABLE_VERSIONS`).
 */
export const NETWORK_VERSIONS: readonly number[] = [1, 2, 3, 4, 5];
/** The versions a training can play and keep: each family's latest (the shares' 3 and 4, the playbook's 5). */
export const TRAINABLE_VERSIONS: readonly number[] = [3, 4, 5];
/** Two versions whose outputs mean the same (1–4: the army's shares; 5: the playbook's knobs): weights carry over. */
export const sameFamily = (a: number, b: number) => (a >= 5) === (b >= 5);

export interface InputInfo {
  id: string;
  name: string;
  hint: string;
}

const GLOBAL_INPUTS: InputInfo[] = [
  { id: "preparation", name: "preparation", hint: "1 while the armies are still being bought and placed" },
  { id: "time", name: "time", hint: "minutes into the battle, a tenth per minute" },
  { id: "credits", name: "credits", hint: "credits to spend, in thousands" },
  { id: "units", name: "units", hint: "our units, as a share of the cap" },
  { id: "pending", name: "on the way", hint: "purchases not arrived yet, a fifth each" },
  { id: "health", name: "health", hint: "our units' average health, 0 … 1" },
  { id: "lead", name: "lead", hint: "our score less theirs, in hundreds" },
  { id: "enemies", name: "enemies seen", hint: "enemies we can identify, a tenth each" },
  { id: "contacts", name: "contacts", hint: "uncertain contacts, a tenth each" },
  { id: "bias", name: "1", hint: "always 1" },
];

const SLOT_INPUTS = (slot: number): InputInfo[] => {
  const n = slot + 1;
  return [
    { id: `obj${n}.owner`, name: `obj ${n} held`, hint: `objective ${n} (by distance from our entry): 1 ours, −1 theirs, 0 nobody's` },
    { id: `obj${n}.capture`, name: `obj ${n} capture`, hint: `objective ${n} being taken: + by us, − by them, by how far` },
    { id: `obj${n}.distance`, name: `obj ${n} distance`, hint: `how far objective ${n} is from our entry, in km` },
    { id: `obj${n}.ours`, name: `obj ${n} ours near`, hint: `our units within ${NEAR_M} m of objective ${n}, a fifth each` },
    { id: `obj${n}.theirs`, name: `obj ${n} theirs near`, hint: `enemies and contacts within ${NEAR_M} m of objective ${n}, a fifth each` },
  ];
};

export const INPUTS: InputInfo[] = [...GLOBAL_INPUTS, ...Array.from({ length: OBJECTIVE_SLOTS }, (_, slot) => SLOT_INPUTS(slot)).flat()];

const clamp = (value: number, low = -1, high = 1) => Math.max(low, Math.min(high, value));
const sign = (holder: Holder) => (holder === "us" ? 1 : holder === "them" ? -1 : 0);

/** The objectives as the slots hold them: nearest our entry first. */
export function objectiveSlots(situation: Situation) {
  return [...situation.objectives].sort((a, b) => a.fromHome - b.fromHome || a.id.localeCompare(b.id)).slice(0, OBJECTIVE_SLOTS);
}

export function features(context: BattleContext, situation: Situation): number[] {
  const wallet = situation.wallet;
  const cap = wallet?.cap ?? context.rules.maxUnits ?? 30;
  const own = situation.own;
  const health = own.length ? own.reduce((sum, unit) => sum + unit.health, 0) / own.length / 100 : 0;
  const scores = situation.scores ?? { us: 0, them: 0 };
  const values: number[] = [
    situation.phase === "preparation" ? 1 : 0,
    clamp(situation.timeS / 600, 0, 2),
    clamp((wallet?.credits ?? 0) / 1000, 0, 3),
    clamp(own.length / Math.max(1, cap), 0, 1),
    clamp((wallet?.pending.length ?? 0) / 5, 0, 2),
    health,
    clamp((scores.us - scores.them) / 100, -3, 3),
    clamp(situation.enemies.length / 10, 0, 2),
    clamp(situation.contacts.length / 10, 0, 2),
    1,
  ];
  const slots = objectiveSlots(situation);
  for (let slot = 0; slot < OBJECTIVE_SLOTS; slot++) {
    const objective = slots[slot];
    if (!objective) {
      values.push(0, 0, 0, 0, 0);
      continue;
    }
    const near = (at: readonly number[]) => distance(at, objective.at) <= NEAR_M;
    values.push(
      sign(objective.owner),
      sign(objective.capturing) * clamp(objective.progress, 0, 1),
      clamp(objective.fromHome / 1000, 0, 3),
      clamp(own.filter((unit) => near(unit.at)).length / 5, 0, 2),
      clamp((situation.enemies.filter((enemy) => near(enemy.at)).length + situation.contacts.filter((contact) => near(contact.at)).length) / 5, 0, 2),
    );
  }
  return values;
}
