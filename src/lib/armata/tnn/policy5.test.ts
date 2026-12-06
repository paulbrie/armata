import { describe, expect, it } from "vitest";
import { sampleContext, sampleView } from "@/lib/armata/fixtures";
import { buildSituation, type Situation } from "@/lib/armata/situation";
import { emptyMemory } from "@/lib/armata/commanders/types";
import { PlaybookCommander } from "@/lib/armata/playbook/playbook";
import { checkNetwork, shapeOf, TnnCommander, tweakWeights, widenWeights } from "@/lib/armata/tnn/commander";
import { forward, weightCount } from "@/lib/armata/tnn/net";
import { features, INPUTS } from "@/lib/armata/tnn/features";
import { outputsFor, outputsOf } from "@/lib/armata/tnn/policy";
import { MENU, OUTPUTS_V5, planFromOutputs, SEED_V5 } from "@/lib/armata/tnn/policy5";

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
