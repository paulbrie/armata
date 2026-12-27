import { describe, expect, it } from "vitest";
import { sampleContext, sampleView } from "@/lib/armata/fixtures";
import { buildSituation, type Situation } from "@/lib/armata/situation";
import { emptyMemory } from "@/lib/armata/commanders/types";
import { PlaybookCommander } from "@/lib/armata/playbook/playbook";
import { checkNetwork, shapeOf, TnnCommander, tweakWeights, widenWeights } from "@/lib/armata/tnn/commander";
import { forward, weightCount } from "@/lib/armata/tnn/net";
import { ARMY_INPUTS, features, INPUTS, inputsOf } from "@/lib/armata/tnn/features";
import { outputsFor, outputsOf } from "@/lib/armata/tnn/policy";
import { MENU, OUTPUTS_V5, OUTPUTS_V6, planFromOutputs, SEED_V5, SEED_V6 } from "@/lib/armata/tnn/policy5";

const context = sampleContext();
function active(credits = 1000): Situation {
  const situation = buildSituation(context, sampleView(1));
  situation.phase = "active";
  situation.offered = null;
  situation.wallet!.credits = credits;
  situation.wallet!.pending = [];
  situation.own = situation.own.filter((unit) => !unit.inside);
  situation.wallet!.units = situation.own.length;
  return situation;
}

/** A version 5 network of 6 hidden whose outputs are SEED_V5 whatever it sees (its links to the outputs 0). */
function seeded() {
  const zero = new Array<number>(weightCount(shapeOf(6, 5))).fill(0);
  for (let index = 0; index < INPUTS.length * 6 + 6; index++) zero[index] = Math.sin(index) * 0.3;
  return { name: "seed", hidden: 6, inputVersion: 5, weights: tweakWeights({ hidden: 6, weights: zero, inputVersion: 5 }, SEED_V5).weights };
}

describe("version 5: a network setting the playbook's knobs", () => {
  it("has outputs of its own, a shape no other version has", () => {
    expect(outputsOf(5)).toBe(OUTPUTS_V5);
    expect(outputsFor(5)).toBe(9 + MENU.length);
    expect([1, 2, 3, 4].map(outputsFor)).not.toContain(outputsFor(5));
    expect(new Set(OUTPUTS_V5.map((output) => output.id)).size).toBe(OUTPUTS_V5.length);
  });

  it("its seed biases are the plan found by playing (rush-am): two of the best tanks, then tanks, runners and air defence, spread, by attack-move", () => {
    const network = seeded();
    expect(() => checkNetwork(network)).not.toThrow();
    const out = forward(shapeOf(6, 5), network.weights, features(context, active()));
    const plan = planFromOutputs(out, "seed");
    expect(plan.open).toEqual([0, 0]);
    expect(plan.spend).toBe(true);
    expect(plan.push).toMatchObject({ mode: "spread", attack: true, keep: 0, open: 2, weigh: 1, bias: [0, 0, 0] });
    expect(plan.army.map((pick) => Math.round(pick.share * 7 * 100) / 100)).toEqual([3, 3, 1, 0, 0, 0, 0]);
    expect(plan.army[0]).toMatchObject({ role: "mbt", pick: 1 });
  });

  it("plays as the playbook given that plan", async () => {
    const network = seeded();
    const situation = active(800);
    const net = await new TnnCommander(network).decide({ context, situation, memory: emptyMemory(), instructions: [] });
    const out = forward(shapeOf(6, 5), network.weights, features(context, situation));
    const book = new PlaybookCommander({ army: [{ share: 1 }] }).play({ context, situation: active(800) }, planFromOutputs(out, "seed"));
    expect(net.orders).toEqual(book.orders);
    expect(net.orders.some((order) => order.kind === "confirm_purchase" && order.variant === "us_m1_abrams_sep_v2")).toBe(true);
    expect(net.rationale).toMatch(/Outputs: go obj 1 0\.00/);
  });

  it("doesn't take another family's weights: version 4's outputs mean other things", () => {
    const v4 = new Array<number>(weightCount(shapeOf(6, 4))).fill(0.1);
    expect(widenWeights(v4, 6, 5)).toHaveLength(v4.length);
    expect(() => checkNetwork({ hidden: 6, weights: widenWeights(v4, 6, 5), inputVersion: 5 })).toThrow(/weights/);
    // within version 1–4 it still widens
    const v2 = new Array<number>(weightCount(shapeOf(6, 2))).fill(0.1);
    expect(widenWeights(v2, 6, 4)).toHaveLength(weightCount(shapeOf(6, 4)));
  });
});

describe("version 6: the playbook's knobs, and inputs that see the armies (#416)", () => {
  it("sees version 5's inputs, then which faction we are and what each army is made of", () => {
    expect(inputsOf(6)).toEqual([...INPUTS, ...ARMY_INPUTS]);
    expect(inputsOf(5)).toBe(INPUTS);
    const situation = active();
    const x = features(context, situation, 6);
    expect(x.slice(0, INPUTS.length)).toEqual(features(context, situation));
    const at = (id: string) => x[inputsOf(6).findIndex((input) => input.id === id)]!;
    expect(at("faction")).toBe(context.me.faction === "us" ? 1 : context.me.faction === "eastern" ? -1 : 0);
    // the sample's own: rifle squads, a Bradley, a supply truck, a Growler (air), recon, an MLRS (artillery)
    expect(at("us.air")).toBeCloseTo(0.2);
    expect(at("us.arty")).toBeCloseTo(0.2);
    expect(at("us.value")).toBeGreaterThan(0);
    situation.enemies = [{ id: 90, kind: "ah_64e_guardian", name: "AH-64E Apache", category: "hel", cost: 410, at: [0, 0] }];
    const seen = features(context, situation, 6);
    expect(seen[inputsOf(6).findIndex((input) => input.id === "them.air")]).toBeCloseTo(0.2);
    expect(seen[inputsOf(6).findIndex((input) => input.id === "them.value")]).toBeCloseTo(0.41);
  });

  it("sees Russia as Eastern, armata.game's East since its api 3 build (#967), and China as neither side's army", () => {
    const factionOf = (faction: string) => {
      const me = { ...context.me, faction };
      return features({ ...context, me }, active(), 6)[inputsOf(6).findIndex((input) => input.id === "faction")];
    };
    expect(factionOf("eastern")).toBe(-1);
    expect(factionOf("russia")).toBe(-1);
    expect(factionOf("us")).toBe(1);
    expect(factionOf("china")).toBe(0);
  });

  it("reads version 5's outputs alike, its air defence may set up, and it can open with helicopters", () => {
    expect(OUTPUTS_V6.slice(0, OUTPUTS_V5.length).map((output) => output.id)).toEqual(OUTPUTS_V5.map((output) => output.id));
    const out = OUTPUTS_V6.map((output) => SEED_V6[output.id] ?? 0);
    const seed = planFromOutputs(out, "six", 6);
    expect(seed.open).toEqual([0, 0]);
    expect(seed.army.find((pick) => pick.role === "air_defense")).not.toHaveProperty("deploys");
    out[OUTPUTS_V6.findIndex((output) => output.id === "opening.heli")] = 1.4;
    const heli = MENU.findIndex((item) => item.id === "heli");
    expect(planFromOutputs(out, "six", 6).open).toEqual([heli, 0, 0]);
    // version 5 has no such output: the same numbers open as before
    expect(planFromOutputs(out, "five", 5).open).toEqual([0, 0]);
  });
});
