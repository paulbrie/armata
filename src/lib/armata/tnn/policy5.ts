import type { Plan } from "@/lib/armata/playbook/playbook";
import { OBJECTIVE_SLOTS } from "@/lib/armata/tnn/features";
import { softmax, type OutputInfo } from "@/lib/armata/tnn/policy";

/**
 * Version 5 (#416): the network sets the playbook's knobs (lib/armata/playbook) at each decision, rather than its own
 * army shares. The playbook was found by playing (rush-am: 26/28 at hard on 101–130, 20/30 on 131–160, against
 * H.16+veh1's 23 and 14): two of the best tanks first, then tanks, cheap runners and some air defence, spread so that
 * every objective we don't hold gets a unit and the rest go where the enemies are, by attack-move.
 * Each output at 0 plays that plan, except the army's wishes and `attack`/`spend` (their seed biases: `SEED_V5`), so
 * a network of zero weights and these biases plays rush-am, and training moves it from there.
 */

/** The kinds of unit a version 5 network wishes for: faction-free (the playbook's filters), in output order. */
export const MENU = [
  { id: "tank", name: "tank", hint: "the dearest main battle tank", pick: { role: "mbt", pick: 1 } },
  { id: "runner", name: "runner", hint: "the cheapest light vehicle: takes objectives nobody holds", pick: { role: "light_vehicle", pick: 0 } },
  { id: "aa", name: "air defence", hint: "the cheapest air-defence vehicle that needn't set up (at most 2)", pick: { role: "air_defense", vehicle: true, deploys: false, pick: 0, max: 2 } },
  { id: "arty", name: "artillery", hint: "the cheapest artillery reaching 1.5 km (at most 3): stands back, sets up, fires at what's seen", pick: { role: "artillery", reach: 1500, pick: 0, max: 3 } },
  // the dearest (the Apache): in 40 games at hard it killed 1.6 units each, T-14s too (#416)
  { id: "heli", name: "attack helicopter", hint: "the dearest helicopter that carries nobody (at most 2)", pick: { role: "helicopter", seats: 0, pick: 1, max: 2 } },
  { id: "ifv", name: "troop carrier", hint: "the dearest light vehicle carrying 6 or more (empty)", pick: { role: "light_vehicle", seats: 6, pick: 1 } },
  { id: "inf", name: "infantry", hint: "the dearest infantry squad", pick: { role: "infantry", pick: 1 } },
] as const;

export const OUTPUTS_V5: OutputInfo[] = [
  ...Array.from({ length: OBJECTIVE_SLOTS }, (_, slot) => ({
    id: `go${slot + 1}`,
    name: `go obj ${slot + 1}`,
    hint: `added to objective ${slot + 1}'s pull on the army (beside its enemies and whether we hold it)`,
  })),
  { id: "attack", name: "attack-move", hint: "above 0: units go by attack-move (fighting on the way); below: they just move" },
  { id: "spend", name: "spend", hint: "above 0: buy now; below: save the credits" },
  { id: "open", name: "take", hint: "how hard objectives we don't hold pull (×e^value)" },
  { id: "keep", name: "keep", hint: "units kept on each objective of ours, whatever else pulls (0 … 3)" },
  { id: "opening", name: "opening", hint: "tanks bought first: 2 + this, rounded (0 … 4)" },
  { id: "weigh", name: "weigh enemies", hint: "how much the enemies about an objective pull (×e^value)" },
  ...MENU.map((item) => ({ id: `want.${item.id}`, name: `want ${item.name}`, hint: `the wish for ${item.hint} (a softmax: the army's share)` })),
];

/**
 * Version 6 (#416): version 5's knobs read the same, its menu's air defence may be one that sets up (the playbook sets
 * it up: the Eastern side has no other vehicle), and one more output, the attack helicopters bought first (before the
 * opening's tanks). Its inputs see what each army is made of (features.ts `ARMY_INPUTS`).
 */
export const MENU_V6 = MENU.map((item) =>
  item.id === "aa"
    ? { ...item, hint: "the cheapest air-defence vehicle (at most 2; one that must set up stands behind the front)", pick: { role: "air_defense", vehicle: true, pick: 0, max: 2 } }
    : item,
);

export const OUTPUTS_V6: OutputInfo[] = [
  ...OUTPUTS_V5.map((output) => (output.id === "want.aa" ? { ...output, hint: `the wish for ${MENU_V6.find((item) => item.id === "aa")!.hint} (a softmax: the army's share)` } : output)),
  { id: "opening.heli", name: "opening helicopters", hint: "attack helicopters bought first, before the opening's tanks: this, rounded (0 … 2)" },
];

const ATTACK = OBJECTIVE_SLOTS;
const SPEND = ATTACK + 1;
const OPEN = SPEND + 1;
const KEEP = OPEN + 1;
const OPENING = KEEP + 1;
const WEIGH = OPENING + 1;
const WANTS = WEIGH + 1;
const OPENING_HELI = WANTS + MENU.length;

/** The output biases of a network that plays rush-am (all its weights 0). */
export const SEED_V5: Record<string, number> = {
  attack: 1,
  spend: 1,
  "want.tank": Math.log(3),
  "want.runner": Math.log(3),
  "want.aa": 0,
  "want.arty": -8,
  "want.heli": -8,
  "want.ifv": -8,
  "want.inf": -8,
};

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Version 6's seed: version 5's (the Apache plan), no helicopter first. */
export const SEED_V6: Record<string, number> = { ...SEED_V5, "opening.heli": 0 };

/** The plan a version 5 (or 6) network's outputs ask for. */
export function planFromOutputs(out: readonly number[], name: string, version = 5): Plan {
  const menu = version >= 6 ? MENU_V6 : MENU;
  const shares = softmax(menu.map((_, index) => out[WANTS + index] ?? 0));
  const opening = Math.round(clamp(2 + (out[OPENING] ?? 0), 0, 4));
  const helicopters = version >= 6 ? Math.round(clamp(out[OPENING_HELI] ?? 0, 0, 2)) : 0;
  const heli = menu.findIndex((item) => item.id === "heli");
  return {
    name,
    army: menu.map((item, index) => ({ ...item.pick, share: shares[index]! })),
    // the opening: the helicopter entry's unit (version 6), then the tank entry's, so many times
    open: [...Array.from({ length: helicopters }, () => heli), ...Array.from({ length: opening }, () => 0)],
    save: true,
    spend: (out[SPEND] ?? 0) > 0,
    arty: { standoff: 0.6, fire: true },
    push: {
      gather: 0,
      defend: true,
      air: 0,
      attack: (out[ATTACK] ?? 0) > 0,
      mode: "spread",
      threat: 700,
      open: 2 * Math.exp(clamp(out[OPEN] ?? 0, -3, 3)),
      group: 1,
      odds: 0,
      keep: Math.round(clamp(out[KEEP] ?? 0, 0, 3)),
      weigh: Math.exp(clamp(out[WEIGH] ?? 0, -3, 3)),
      bias: Array.from({ length: OBJECTIVE_SLOTS }, (_, slot) => out[slot] ?? 0),
    },
  };
}
