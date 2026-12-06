import { describe, expect, it } from "vitest";
import { sampleContext, sampleView } from "@/lib/armata/fixtures";
import { buildSituation, type Situation } from "@/lib/armata/situation";
import { features, INPUTS, OBJECTIVE_SLOTS, objectiveSlots } from "@/lib/armata/tnn/features";
import { act, apportion, CATEGORIES, emptyPolicyMemory, groupSize, guarded, mixPick, OUTPUTS, playLabel, quiet, softmax, spotOf, THREAT_M } from "@/lib/armata/tnn/policy";
import { distance } from "@/lib/armata/situation";
import { shapeOf, TnnCommander, TNN_REPLY, checkNetwork, NetworkMismatchError, widenState, widenWeights } from "@/lib/armata/tnn/commander";
import { startState } from "@/lib/armata/tnn/es";
import { INPUT_VERSION } from "@/lib/armata/tnn/features";
import { forward, weightCount } from "@/lib/armata/tnn/net";
import { emptyMemory } from "@/lib/armata/commanders/types";

const context = sampleContext();
const preparation = () => buildSituation(context, sampleView(1));
/** The sample, as if the battle were on: credits to spend, the whole shop open, nobody inside anything. */
function active(credits = 1000): Situation {
  const situation = preparation();
  situation.phase = "active";
  situation.offered = null;
  situation.wallet!.credits = credits;
  situation.wallet!.pending = [];
  situation.wallet!.units = situation.own.length;
  situation.own = situation.own.filter((unit) => !unit.inside);
  return situation;
}

/** outputs: the three objectives' wishes, attack, spend, dear, then one wish per category */
function outputs(o: Partial<{ go: number[]; attack: number; spend: number; dear: number; buy: Partial<Record<(typeof CATEGORIES)[number], number>> }>) {
  const go = o.go ?? [0, 0, 0];
  return [...go, o.attack ?? 1, o.spend ?? -1, o.dear ?? 0, ...CATEGORIES.map((category) => o.buy?.[category] ?? 0)];
}

describe("the tiny net's inputs", () => {
  it("are a fixed list of numbers, the objectives nearest our entry first", () => {
    const x = features(context, preparation());
    expect(x).toHaveLength(INPUTS.length);
    expect(INPUTS).toHaveLength(10 + 5 * OBJECTIVE_SLOTS);
    expect(x.every((value) => Number.isFinite(value) && Math.abs(value) <= 3)).toBe(true);
    const at = (id: string) => x[INPUTS.findIndex((input) => input.id === id)];
    expect(at("preparation")).toBe(1);
    expect(at("credits")).toBeCloseTo(0.08);
    expect(at("units")).toBeCloseTo(9 / 30);
    expect(at("obj1.distance")).toBeCloseTo(0.601);
    expect(at("obj3.distance")).toBeCloseTo(1.523);
    expect(objectiveSlots(preparation()).map((objective) => objective.id)).toEqual(["crossroads", "bridge", "hill"]);
  });

  it("say who holds an objective and who is near it", () => {
    const situation = active();
    situation.objectives[0]!.owner = "them";
    situation.objectives[1]!.capturing = "us";
    situation.objectives[1]!.progress = 0.5;
    situation.enemies = [{ id: 90, kind: "x", name: "x", category: "veh", cost: 100, at: [880, 910] }];
    const x = features(context, situation);
    const at = (id: string) => x[INPUTS.findIndex((input) => input.id === id)];
    expect(at("obj1.owner")).toBe(-1);
    expect(at("obj2.capture")).toBe(0.5);
    expect(at("obj1.theirs")).toBeCloseTo(0.2);
    expect(at("preparation")).toBe(0);
  });
});

describe("the tiny net's outputs as orders", () => {
  it("shares out whole units by largest remainder", () => {
    expect(apportion([0.5, 0.3, 0.2], 7)).toEqual([4, 2, 1]);
    expect(apportion([1 / 3, 1 / 3, 1 / 3], 2)).toEqual([1, 1, 0]);
    expect(softmax([0, 0]).map((value) => value.toFixed(2))).toEqual(["0.50", "0.50"]);
  });

  it("version 1: buys the most wanted affordable category, as dear as asked, sent to the most wanted objective", () => {
    const { orders } = act(context, active(500), outputs({ spend: 1, dear: 5, buy: { veh: 2, inf: 1 }, go: [0, 3, 0] }), emptyPolicyMemory(), 1);
    const buys = orders.filter((order) => order.kind === "confirm_purchase");
    // 500 credits: the dearest vehicle it can afford (Abrams 320); with 180 left no vehicle is, so infantry (90) twice
    expect(buys.map((order) => order.kind === "confirm_purchase" && order.variant)).toEqual(["us_m1_abrams_sep_v2", "rifle_squad", "rifle_squad"]);
    expect(buys[0]).toMatchObject({ destination: [794, 294] });
  });

  it("version 2: keeps the army mix the net wants, buying what is furthest below its share", () => {
    // all six wished alike: each purchase fills the emptiest category it can afford
    const situation = active(2000);
    const counts = (categories: (string | null)[]) => CATEGORIES.map((category) => categories.filter((item) => item === category).length);
    const fielded = counts(situation.own.map((unit) => unit.category));
    const { orders } = act(context, situation, outputs({ spend: 1, dear: -5 }), emptyPolicyMemory(), 2);
    const bought = orders.flatMap((order) => (order.kind === "confirm_purchase" ? [context.units[order.variant]?.category ?? null] : []));
    expect(bought).toHaveLength(3);
    // never two of a category while another affordable one has fewer
    const after = counts(bought).map((count, index) => count + fielded[index]!);
    for (const category of new Set(bought)) {
      const index = CATEGORIES.indexOf(category as (typeof CATEGORIES)[number]);
      expect(counts(bought)[index]).toBeLessThanOrEqual(1 + Math.max(0, Math.min(...after) - fielded[index]!));
    }
    expect(new Set(bought).size).toBeGreaterThan(1);
  });

  it("mixPick: the category furthest below its share, the more wanted on a tie, only what it can afford", () => {
    // wanted: half vehicles, half infantry; have 3 vehicles, 0 infantry → infantry
    expect(mixPick([0.5, 0.5, 0, 0, 0, 0], [0, 3, 0, 0, 0, 0], () => true)).toBe(0);
    // infantry unaffordable → the next furthest below (vehicles still under 50% of 4? 2 − 3 < 0: recon, 0 share, gap 0)
    expect(mixPick([0.5, 0.5, 0, 0, 0, 0], [0, 3, 0, 0, 0, 0], (index) => index !== 0)).toBe(2);
    // a tie: the more wanted
    expect(mixPick([0.2, 0.4, 0.4, 0, 0, 0], [0, 0, 0, 0, 0, 0], () => true)).toBe(1);
    expect(mixPick([0.2, 0.4, 0.4, 0, 0, 0], [0, 0, 0, 0, 0, 0], () => false)).toBe(-1);
  });

  it("version 4: dear names a price in the whole category, and the credits wait until it is affordable", () => {
    const vehicles = context.shop.filter((item) => item.category === "veh").sort((a, b) => a.cost - b.cost);
    const dearest = vehicles.at(-1)!;
    const only = (dear: number) => [...outputs({ spend: 1, dear, buy: { veh: 5, inf: -5, rec: -5, sup: -5, air: -5, hel: -5 } }), 0, 0];
    const buys = (result: ReturnType<typeof act>) => result.orders.flatMap((order) => (order.kind === "confirm_purchase" ? [order.variant] : []));
    // short of the dearest vehicle: nothing bought (version 3 would take the dearest it can afford now)
    const poor = act(context, active(dearest.cost - 1), only(5), emptyPolicyMemory(), 4);
    expect(buys(poor)).toEqual([]);
    expect(poor.notes).toContain(`saving for ${dearest.name}`);
    expect(buys(act(context, active(dearest.cost - 1), only(5), emptyPolicyMemory(), 3))).not.toEqual([]);
    // enough: the dearest; cheap: the cheapest, as many as it may buy at once
    expect(buys(act(context, active(dearest.cost), only(5), emptyPolicyMemory(), 4))).toEqual([dearest.key]);
    expect(new Set(buys(act(context, active(5000), only(-5), emptyPolicyMemory(), 4)))).toEqual(new Set([vehicles[0]!.key]));
  });

  it("saves when told to", () => {
    const { orders } = act(context, active(), outputs({ spend: -1 }), emptyPolicyMemory());
    expect(orders.some((order) => order.kind === "confirm_purchase")).toBe(false);
  });

  it("splits the army across the objectives and keeps units where they were sent", () => {
    const memory = emptyPolicyMemory();
    const situation = active();
    const first = act(context, situation, outputs({ go: [10, 0, -10] }), memory);
    const moves = first.orders.filter((order) => order.kind === "attack_move");
    expect(moves).toHaveLength(1);
    expect(moves[0]).toMatchObject({ goal: [888, 900] });
    expect(moves[0]!.kind === "attack_move" && moves[0]!.units.length).toBe(situation.own.length);

    // the same wish again: nobody idle away from it is re-sent, only the idle ones still far off
    for (const unit of situation.own) unit.state = "moving";
    const again = act(context, situation, outputs({ go: [10, 0, -10] }), memory);
    expect(again.orders.filter((order) => order.kind === "attack_move")).toEqual([]);

    // an even split now: half of them move to the bridge; plain moves when attack is off
    const split = act(context, situation, outputs({ go: [0, 0, -50], attack: -1 }), memory);
    const toBridge = split.orders.find((order) => order.kind === "move");
    expect(toBridge).toMatchObject({ goal: [794, 294] });
    expect(toBridge!.kind === "move" && toBridge!.units.length).toBe(Math.floor(situation.own.length / 2));
  });

  it("orders no moves in preparation, and nothing once the battle is over", () => {
    const { orders } = act(context, preparation(), outputs({ go: [5, 0, 0], spend: -1 }), emptyPolicyMemory());
    expect(orders).toEqual([]);
    const over = active();
    over.result = "won";
    expect(act(context, over, outputs({ spend: 1 }), emptyPolicyMemory()).orders).toEqual([]);
  });
});

describe("TnnCommander", () => {
  const shape = shapeOf(4);
  const network = { name: "Scout", hidden: 4, weights: new Array(weightCount(shape)).fill(0.1), inputVersion: INPUT_VERSION };

  it("decides from its weights, says what it saw, and answers a chat line it can't read", async () => {
    const commander = new TnnCommander(network);
    expect(commander).toMatchObject({ kind: "tnn", model: "Scout" });
    const decision = await commander.decide({
      context,
      situation: active(),
      memory: emptyMemory(),
      instructions: [{ id: 1, text: "focus red-2", fresh: true }],
    });
    expect(decision.plan).toMatch(/Tiny net “Scout” \(25 inputs, 4 hidden, 14 outputs\)/);
    expect(decision.rationale).toMatch(new RegExp(OUTPUTS[0]!.name));
    expect(decision.orders.length).toBeGreaterThan(0);
    expect(decision.reply).toBe(TNN_REPLY);
  });

  it("refuses a network of another shape or inputs' version", () => {
    expect(() => checkNetwork({ ...network, weights: [1, 2] })).toThrow(NetworkMismatchError);
    expect(() => checkNetwork({ ...network, inputVersion: 6 })).toThrow(/version/);
    // version 5 has outputs of its own (the playbook's knobs): another shape
    expect(() => checkNetwork({ ...network, inputVersion: 5 })).toThrow(/weights/);
    // the versions before #416's army mix and its focus/group still play, in their own (smaller) shape
    expect(() => checkNetwork({ ...network, inputVersion: 1 })).toThrow(/weights/);
    const older = new Array(weightCount(shapeOf(4, 2))).fill(0.1);
    expect(() => checkNetwork({ ...network, weights: older, inputVersion: 1 })).not.toThrow();
    expect(() => checkNetwork({ ...network, weights: older, inputVersion: 2 })).not.toThrow();
  });

  it("widens a version 2 network with zeros: its outputs as they were, the new ones 0", () => {
    for (const hidden of [0, 4]) {
      const old = shapeOf(hidden, 2);
      const weights = Array.from({ length: weightCount(old) }, (_, index) => Math.sin(index + 1));
      const wide = widenWeights(weights, hidden);
      expect(wide).toHaveLength(weightCount(shapeOf(hidden)));
      const x = Array.from({ length: INPUTS.length }, (_, index) => Math.cos(index));
      const before = forward(old, weights, x);
      const after = forward(shapeOf(hidden), wide, x);
      expect(after.slice(0, before.length).map((value) => value.toFixed(9))).toEqual(before.map((value) => value.toFixed(9)));
      expect(after.slice(before.length)).toEqual([0, 0]);
      // already wide, or of no known shape: as it is
      expect(widenWeights(wide, hidden)).toEqual(wide);
      expect(widenWeights([1, 2, 3], hidden)).toEqual([1, 2, 3]);
    }
    const state = { ...startState(new Array(weightCount(shapeOf(4, 2))).fill(0.5), 7), best: { w: new Array(weightCount(shapeOf(4, 2))).fill(1), exam: null!, gen: 3 } };
    const wide = widenState(state, 4);
    expect([wide.w.length, wide.m.length, wide.v.length, wide.best!.w.length]).toEqual(new Array(4).fill(weightCount(shapeOf(4))));
    expect(widenState(wide, 4)).toBe(wide);
  });
});

describe("version 3's focus and group", () => {
  it("plays as version 2 with both at 0", () => {
    const situation = active(2000);
    const v2 = act(context, structuredClone(situation), outputs({ go: [1, 0.5, -1], spend: 1 }), emptyPolicyMemory(), 2);
    const v3 = act(context, structuredClone(situation), [...outputs({ go: [1, 0.5, -1], spend: 1 }), 0, 0], emptyPolicyMemory(), 3);
    expect(v3.orders).toEqual(v2.orders);
    expect(v3.shares).toEqual(v2.shares);
  });

  it("focus: sharper shares above 0, flatter below", () => {
    const go = [1, 0.5, -1];
    const top = (focus: number) => Math.max(...act(context, active(), [...outputs({ go }), focus, 0], emptyPolicyMemory(), 3).shares);
    expect(top(1)).toBeGreaterThan(top(0));
    expect(top(-1)).toBeLessThan(top(0));
    // too far either way is held to e^±2
    expect(top(50)).toBe(top(2));
  });

  it("group: units bought gather at home, and go to an objective we don't hold only enough together", () => {
    expect([groupSize(-1), groupSize(0), groupSize(0.1), groupSize(0.25), groupSize(1), groupSize(9)]).toEqual([1, 1, 1, 2, 5, 5]);
    const situation = active(2000);
    for (const objective of situation.objectives) objective.owner = null;
    // everyone to objective 1, by groups of 5: three units, so they wait
    situation.own = situation.own.slice(0, 3);
    situation.wallet!.units = 3;
    const few = situation.own.length;
    const waiting = act(context, situation, [...outputs({ go: [10, 0, -10], spend: 1 }), 0, 1], emptyPolicyMemory(), 3);
    expect(waiting.orders.filter((order) => order.kind === "attack_move")).toEqual([]);
    expect(waiting.notes.join(" ")).toMatch(/wait for \d+ more/);
    const purchases = waiting.orders.filter((order) => order.kind === "confirm_purchase");
    expect(purchases.length).toBeGreaterThan(0);
    expect(purchases.every((order) => order.kind === "confirm_purchase" && order.destination?.[0] === context.home[0] && order.destination?.[1] === context.home[1])).toBe(true);
    // a group as big as they are goes
    const going = act(context, situation, [...outputs({ go: [10, 0, -10] }), 0, (few - 1) / 4], emptyPolicyMemory(), 3);
    expect(going.orders.find((order) => order.kind === "attack_move")).toMatchObject({ goal: [888, 900] });
    // to an objective we hold, they go however few
    const slot = objectiveSlots(situation)[0]!;
    slot.owner = "us";
    const holding = act(context, situation, [...outputs({ go: [10, 0, -10] }), 0, 1], emptyPolicyMemory(), 3);
    expect(holding.orders.find((order) => order.kind === "attack_move")).toMatchObject({ goal: [888, 900] });
  });
});

describe("a test's what-ifs on how the army is placed", () => {
  it("spread: each unit to a spot of its own inside the objective, the same one every time", () => {
    const spots = Array.from({ length: 12 }, (_, id) => spotOf(id + 1, [1000, 1000], 100));
    expect(spots.every((spot) => distance(spot, [1000, 1000]) >= 24 && distance(spot, [1000, 1000]) <= 81)).toBe(true);
    for (let a = 0; a < spots.length; a++) for (let b = a + 1; b < spots.length; b++) expect(distance(spots[a]!, spots[b]!)).toBeGreaterThan(5);
    expect(spotOf(7, [1000, 1000], 100)).toEqual(spots[6]);
    // a map without radii: 50 m
    expect(distance(spotOf(3, [0, 0], 0), [0, 0])).toBeLessThanOrEqual(41);

    const situation = active();
    const memory = emptyPolicyMemory();
    const { orders, notes } = act(context, situation, outputs({ go: [10, 0, -10] }), memory, 4, { spread: true });
    const moves = orders.filter((order) => order.kind === "attack_move");
    expect(moves).toHaveLength(situation.own.length);
    expect(moves.every((order) => order.kind === "attack_move" && order.units.length === 1)).toBe(true);
    expect(new Set(moves.map((order) => order.kind === "attack_move" && order.goal.join())).size).toBe(situation.own.length);
    expect(notes.join(" ")).toMatch(/spread/);
    // standing idle on its spot, a unit isn't sent again
    for (const order of moves) if (order.kind === "attack_move") situation.own.find((unit) => unit.id === order.units[0])!.at = order.goal;
    for (const unit of situation.own) unit.state = "idle";
    expect(act(context, situation, outputs({ go: [10, 0, -10] }), memory, 4, { spread: true }).orders.filter((order) => order.kind === "attack_move")).toEqual([]);
  });

  it("guard: a quiet objective of ours keeps so many, the rest go where they are needed", () => {
    expect(guarded([6, 3, 1], [0.6, 0.3, 0.1], [true, false, false], 1)).toEqual([1, 7, 2]);
    expect(guarded([6, 3, 1], [0.6, 0.3, 0.1], [true, true, true], 1)).toEqual([6, 3, 1]);
    expect(guarded([2, 3, 1], [0.6, 0.3, 0.1], [true, false, false], 2)).toEqual([2, 3, 1]);

    const situation = active();
    const [first, second] = objectiveSlots(situation);
    first!.owner = "us";
    first!.capturing = null;
    first!.contested = false;
    situation.enemies = [];
    situation.contacts = [];
    expect(quiet(situation, first!)).toBe(true);
    expect(quiet(situation, second!)).toBe(false);
    situation.contacts = [{ id: 70, at: [first!.at[0] + THREAT_M - 10, first!.at[1]], radius: 60 } as (typeof situation.contacts)[number]];
    expect(quiet(situation, first!)).toBe(false);
    situation.contacts = [];

    // everyone is wanted at the first objective, which is ours and quiet: one stays, the rest go to the second
    const { orders, notes } = act(context, situation, outputs({ go: [10, 0, -10] }), emptyPolicyMemory(), 4, { guard: 1 });
    const goals = orders.filter((order) => order.kind === "attack_move");
    const to = (point: readonly number[]) => goals.find((order) => order.kind === "attack_move" && order.goal.join() === point.join());
    expect(to(first!.at)!.kind === "attack_move" && to(first!.at)!.units.length).toBe(1);
    expect(to(second!.at)!.kind === "attack_move" && to(second!.at)!.units.length).toBe(situation.own.length - 1);
    expect(notes.join(" ")).toMatch(/freed from quiet objectives \(guard 1\)/);
    expect(playLabel({ spread: true, guard: 1 })).toBe("spread, guard 1");
  });
});
