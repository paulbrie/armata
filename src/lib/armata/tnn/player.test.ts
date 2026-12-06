import { describe, expect, it } from "vitest";
import { rawSampleViews, sampleBriefing, sampleContext } from "@/lib/armata/fixtures";
import { emptyMemory } from "@/lib/armata/commanders/types";
import { buildSituation } from "@/lib/armata/situation";
import { PlainViewSchema } from "@/schemas/armata/view";
import { toWireOrders } from "@/lib/armata/orders";
import { TnnCommander, shapeOf } from "@/lib/armata/tnn/commander";
import { INPUT_VERSION, INPUTS } from "@/lib/armata/tnn/features";
import { dice, randomWeights } from "@/lib/armata/tnn/net";
import { OUTPUTS } from "@/lib/armata/tnn/policy";
import { DECIDE_EVERY_S, networkFile } from "@/lib/armata/tnn/network-file";
import { createTnnPlayer } from "@/lib/armata/tnn/player";

const weights = randomWeights(shapeOf(6), dice(416), 1);
const file = networkFile({
  id: "6f1c1a52-3c1e-4a4f-9d55-0d5d2c1f6a10",
  name: "H.16",
  hidden: 6,
  inputVersion: INPUT_VERSION,
  weights,
  exam: { games: 8, wins: 8, losses: 0, lead: 109, fitness: 5.59 },
  exposedAt: "2026-12-06T13:00:00.000Z",
});

describe("a network file", () => {
  it("has the weights and says what it reads and does, in the weights' order", () => {
    expect(file.format).toBe("armata-tnn-network");
    expect(file.inputs.map((input) => input.id)).toEqual(INPUTS.map((input) => input.id));
    expect(file.outputs.map((output) => output.id)).toEqual(OUTPUTS.map((output) => output.id));
    expect(file.weights).toHaveLength(weights.length);
    expect(file.decideEveryS).toBe(DECIDE_EVERY_S);
    // a version 2 network has two outputs fewer (focus and group came with version 3)
    const v2 = networkFile({ ...file, inputVersion: 2, weights: randomWeights(shapeOf(6, 2), dice(1)) });
    expect(v2.outputs).toHaveLength(OUTPUTS.length - 2);
  });
});

describe("createTnnPlayer", () => {
  it("decides as the lab's commander does, in Armata's own orders, and says ready in preparation", async () => {
    // JSON in, as the page hands it out and a script reads it
    const player = createTnnPlayer({ network: JSON.parse(JSON.stringify(file)), briefing: sampleBriefing });
    const view = rawSampleViews[1];
    const orders = player.decide(view);

    const context = sampleContext();
    const commander = new TnnCommander({ name: "H.16", hidden: 6, weights, inputVersion: INPUT_VERSION });
    const situation = buildSituation(context, PlainViewSchema.parse(view));
    const decision = await commander.decide({ context, situation, memory: emptyMemory(), instructions: [] });
    const expected = decision.orders.some((order) => order.kind === "confirm_purchase") ? [...decision.orders, { kind: "ready" as const }] : decision.orders;
    expect(situation.phase).toBe("preparation");
    expect(orders).toEqual(toWireOrders(expected, 1));
    expect(player.name).toBe("H.16");
  });

  it("refuses a file that isn't a network, or a network of another shape", () => {
    expect(() => createTnnPlayer({ network: { name: "x" }, briefing: sampleBriefing })).toThrow();
    expect(() => createTnnPlayer({ network: { ...file, weights: weights.slice(1) }, briefing: sampleBriefing })).toThrow(/weights/);
  });
});
