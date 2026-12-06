import { describe, expect, it } from "vitest";
import { sampleContext, sampleView } from "@/lib/armata/fixtures";
import { buildSituation, distance, type Situation } from "@/lib/armata/situation";
import { emptyMemory, type Commander, type DecisionInput } from "@/lib/armata/commanders/types";
import type { CommanderDecision } from "@/schemas/armata/orders";
import { AT_ANCHOR_M, holdFires, holdLabel, withHold } from "@/lib/armata/tnn/hold";

const context = sampleContext();
/** The sample, as if the battle were on, nobody inside anything. */
function active(): Situation {
  const situation = buildSituation(context, sampleView(1));
  situation.phase = "active";
  situation.own = situation.own.filter((unit) => !unit.inside);
  situation.enemies = [];
  situation.contacts = [];
  situation.scores = { us: 0, them: 0 };
  situation.objectives.forEach((objective) => (objective.owner = null));
  return situation;
}
const input = (situation: Situation): DecisionInput => ({ context, situation, memory: emptyMemory(), instructions: [] });
const enemies = (count: number) =>
  Array.from({ length: count }, (_, index) => ({ id: 900 + index, kind: "x", name: "x", category: "veh", cost: 100, at: [0, 0] as [number, number] }));

/** A network stand-in: the same orders every time. */
const network: Commander = {
  kind: "tnn",
  model: "H.16",
  decide: async (): Promise<CommanderDecision> => ({
    plan: "",
    rationale: "the net's",
    reply: "",
    orders: [
      { kind: "attack_move", units: [1], goal: [10, 10] },
      { kind: "move", units: [2], goal: [20, 20] },
      { kind: "confirm_purchase", variant: "tank", carrier: null, destination: [30, 30] },
    ],
  }),
};

describe("the hold rule", () => {
  it("fires on the enemies seen against our units, or on the lead, only with an objective of ours", () => {
    const situation = active();
    const units = situation.own.length;
    situation.enemies = enemies(Math.ceil(units * 1.5));
    expect(holdFires({ ratio: 1.5 }, input(situation))).toBe(false); // nothing held
    situation.objectives[1]!.owner = "us";
    expect(holdFires({ ratio: 1.5 }, input(situation))).toBe(true);
    expect(holdFires({ ratio: 2 }, input(situation))).toBe(Math.ceil(units * 1.5) >= 2 * units);
    expect(holdFires({ lead: 100 }, input(situation))).toBe(false);
    situation.scores = { us: 180, them: 40 };
    expect(holdFires({ lead: 100 }, input(situation))).toBe(true);
    situation.phase = "preparation";
    expect(holdFires({ lead: 100 }, input(situation))).toBe(false);
  });

  it("leaves the network's decision alone while it doesn't fire", async () => {
    const decision = await withHold(network, { ratio: 2 }).decide(input(active()));
    expect(decision).toEqual(await network.decide(input(active())));
  });

  it("when it fires: the network's moves give way, everyone away goes to one held objective, purchases arrive there", async () => {
    const situation = active();
    situation.objectives[2]!.owner = "us";
    situation.scores = { us: 209, them: 36 };
    const anchor = situation.objectives[2]!;
    const decision = await withHold(network, { lead: 100 }).decide(input(situation));
    const away = situation.own.filter((unit) => distance(unit.at, anchor.at) > AT_ANCHOR_M).map((unit) => unit.id);
    expect(away.length).toBeGreaterThan(0);
    expect(decision.orders).toEqual([
      { kind: "confirm_purchase", variant: "tank", carrier: null, destination: anchor.at },
      { kind: "attack_move", units: away, goal: anchor.at },
    ]);
    expect(decision.rationale).toContain(`hold +100: all to ${anchor.id}`);
  });

  it("keeps its objective while it is ours, so the army doesn't swing between two", async () => {
    const situation = active();
    situation.scores = { us: 300, them: 0 };
    situation.objectives[0]!.owner = "us";
    const held = withHold(network, { lead: 100 });
    const first = await held.decide(input(situation));
    const goal = (decision: CommanderDecision) => decision.orders.find((order) => order.kind === "attack_move");
    const firstGoal = goal(first)!;
    // a second objective of ours, with the whole army standing on it
    const second = situation.objectives.find((objective) => objective.id !== situation.objectives[0]!.id)!;
    second.owner = "us";
    situation.own.forEach((unit) => (unit.at = [...second.at] as [number, number]));
    situation.tick += 600;
    const next = await held.decide(input(situation));
    expect(goal(next)).toMatchObject({ goal: (firstGoal as { goal: unknown }).goal });
    // lost: the next one is chosen afresh (the one the army stands on: nobody needs to move)
    situation.objectives[0]!.owner = "them";
    situation.tick += 600;
    expect(goal(await held.decide(input(situation)))).toBeUndefined();
  });

  it("is named by its trigger", () => {
    expect(holdLabel({ ratio: 1.5 })).toBe("hold ×1.5");
    expect(holdLabel({ lead: 100 })).toBe("hold +100");
    expect(holdLabel({ ratio: 1.5, lead: 150 })).toBe("hold ×1.5/+150");
  });
});
