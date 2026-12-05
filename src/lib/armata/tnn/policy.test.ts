import { describe, expect, it } from "vitest";
import { sampleContext, sampleView } from "@/lib/armata/fixtures";
import { buildSituation, type Situation } from "@/lib/armata/situation";
import { features, INPUTS, OBJECTIVE_SLOTS, objectiveSlots } from "@/lib/armata/tnn/features";
import { act, apportion, CATEGORIES, emptyPolicyMemory, mixPick, OUTPUTS, softmax } from "@/lib/armata/tnn/policy";
import { shapeOf, TnnCommander, TNN_REPLY, checkNetwork, NetworkMismatchError } from "@/lib/armata/tnn/commander";
import { INPUT_VERSION } from "@/lib/armata/tnn/features";
import { weightCount } from "@/lib/armata/tnn/net";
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
    expect(decision.plan).toMatch(/Tiny net “Scout” \(25 inputs, 4 hidden, 12 outputs\)/);
    expect(decision.rationale).toMatch(new RegExp(OUTPUTS[0]!.name));
    expect(decision.orders.length).toBeGreaterThan(0);
    expect(decision.reply).toBe(TNN_REPLY);
  });

  it("refuses a network of another shape or inputs' version", () => {
    expect(() => checkNetwork({ ...network, weights: [1, 2] })).toThrow(NetworkMismatchError);
    expect(() => checkNetwork({ ...network, inputVersion: INPUT_VERSION + 1 })).toThrow(/version/);
    // the version before #416's army mix still plays (it buys its old way)
    expect(() => checkNetwork({ ...network, inputVersion: 1 })).not.toThrow();
  });
});
