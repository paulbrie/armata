import { distance, type BattleContext, type Holder, type Situation, type UnitInfo } from "@/lib/armata/situation";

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
 * (#416, policy5.ts) has outputs of its own: the playbook's knobs. 6 (#416, policy6.ts): the playbook's knobs and the
 * helicopters it opens with, and inputs of its own: these and what each army is made of (`ARMY_INPUTS`). A training is
 * of 3, 4, 5 or 6 (`TRAINABLE_VERSIONS`).
 */
export const NETWORK_VERSIONS: readonly number[] = [1, 2, 3, 4, 5, 6];
/** The versions a training can play and keep: each family's latest (the shares' 3 and 4, the playbook's 5 and 6). */
export const TRAINABLE_VERSIONS: readonly number[] = [3, 4, 5, 6];
/** A version's family: versions whose inputs and outputs mean the same (1–4; 5; 6), whose weights carry over. */
const familyOf = (version: number) => (version >= 6 ? 6 : version >= 5 ? 5 : 1);
export const sameFamily = (a: number, b: number) => familyOf(a) === familyOf(b);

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

/** The kinds of unit version 6 counts in each army, in order: a unit is the first kind it fits. */
const KINDS: { id: string; name: string; is: (info: UnitInfo) => boolean }[] = [
  { id: "aa", name: "air defence", is: (info) => info.roles.includes("air_defense") },
  { id: "arty", name: "artillery", is: (info) => info.indirect || info.roles.includes("artillery") },
  { id: "air", name: "aircraft", is: (info) => info.category === "hel" || info.category === "air" },
  { id: "armor", name: "tanks", is: (info) => info.roles.includes("mbt") || info.roles.includes("light_tank") },
  { id: "light", name: "light vehicles", is: (info) => info.maxHp !== null },
  { id: "foot", name: "infantry", is: () => true },
];

/**
 * Version 6's inputs after `INPUTS` (#416): which faction we are, what each army is made of (ours: all of it;
 * theirs: what we see now), and what each is worth. So a network can answer what it meets (air defence for their
 * helicopters, say), which version 5 couldn't see.
 */
export const ARMY_INPUTS: InputInfo[] = [
  { id: "faction", name: "faction", hint: "1 when we are the US, −1 the Eastern side (0 another)" },
  ...KINDS.map((kind) => ({ id: `us.${kind.id}`, name: `our ${kind.name}`, hint: `our ${kind.name}, a fifth each` })),
  ...KINDS.map((kind) => ({ id: `them.${kind.id}`, name: `their ${kind.name}`, hint: `their ${kind.name} we see now, a fifth each` })),
  { id: "us.value", name: "our worth", hint: "what our units cost, in thousands" },
  { id: "them.value", name: "their worth seen", hint: "what the enemies we see cost, in thousands" },
];

/** The inputs a version's networks see, in the weights' order. */
export const inputsOf = (version: number): InputInfo[] => (version >= 6 ? [...INPUTS, ...ARMY_INPUTS] : INPUTS);

const clamp = (value: number, low = -1, high = 1) => Math.max(low, Math.min(high, value));
const sign = (holder: Holder) => (holder === "us" ? 1 : holder === "them" ? -1 : 0);

/** The objectives as the slots hold them: nearest our entry first. */
export function objectiveSlots(situation: Situation) {
  return [...situation.objectives].sort((a, b) => a.fromHome - b.fromHome || a.id.localeCompare(b.id)).slice(0, OBJECTIVE_SLOTS);
}

/** What each army is made of (`ARMY_INPUTS`, version 6). */
function armyFeatures(context: BattleContext, situation: Situation): number[] {
  const count = (kinds: string[]) =>
    KINDS.map((kind) => clamp(kinds.filter((each) => each === kind.id).length / 5, 0, 2));
  const kindOf = (key: string, category?: string | null) => {
    const info = context.units[key];
    if (info) return KINDS.find((kind) => kind.is(info))!.id;
    // a kind the briefing doesn't list: by its category alone
    return category === "hel" || category === "air" ? "air" : category === "veh" ? "light" : "foot";
  };
  const costOf = (key: string) => context.units[key]?.cost ?? 0;
  // #967: Russia is Eastern's roster under armata.game's api 3 name
  const faction = context.me.faction === "us" ? 1 : context.me.faction === "eastern" || context.me.faction === "russia" ? -1 : 0;
  return [
    faction,
    ...count(situation.own.map((unit) => kindOf(unit.kind, unit.category))),
    ...count(situation.enemies.map((enemy) => kindOf(enemy.kind, enemy.category))),
    clamp(situation.own.reduce((sum, unit) => sum + costOf(unit.kind), 0) / 1000, 0, 5),
    clamp(situation.enemies.reduce((sum, enemy) => sum + (enemy.cost ?? costOf(enemy.kind)), 0) / 1000, 0, 5),
  ];
}

/** A version's inputs now (`inputsOf(version)`): version 6 sees the armies too. */
export function features(context: BattleContext, situation: Situation, version: number = INPUT_VERSION): number[] {
  const base = baseFeatures(context, situation);
  return version >= 6 ? [...base, ...armyFeatures(context, situation)] : base;
}

function baseFeatures(context: BattleContext, situation: Situation): number[] {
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
