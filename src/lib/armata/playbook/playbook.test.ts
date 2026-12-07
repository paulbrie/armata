import { describe, expect, it } from "vitest";
import { sampleBriefing, sampleView } from "@/lib/armata/fixtures";
import { BriefingSchema } from "@/schemas/armata/briefing";
import type { CommanderOrder } from "@/schemas/armata/orders";
import { buildBattleContext, buildSituation, distance, type Situation } from "@/lib/armata/situation";
import { emptyMemory } from "@/lib/armata/commanders/types";
import { frontOf, PlanSchema, PlaybookCommander } from "@/lib/armata/playbook/playbook";

/** The sample briefing with weapons: the MLRS fires rockets over the hills (200 m – 2 km), the Abrams a gun. */
function armedContext() {
  const briefing = structuredClone(sampleBriefing) as unknown as {
    rules: { weapons?: Record<string, unknown>; catalog: { units: Record<string, Record<string, unknown>> }[] };
  };
  briefing.rules.weapons = {
    rockets: { range_m: 2000, min_range_m: 200, trajectory: "indirect", stationary: true },
    gun: { range_m: 700, min_range_m: 0, trajectory: "direct", stationary: false },
  };
  const units = briefing.rules.catalog[0]!.units;
  units.us_m270_mlrs_m270a2!.mounts = [{ weapons: ["rockets"] }];
  units.us_m270_mlrs_m270a2!.capabilities = { deploy: { seconds: 3 } };
  units.us_m1_abrams_sep_v2!.mounts = [{ weapons: ["gun"] }];
  return buildBattleContext(BriefingSchema.parse(briefing));
}

const context = armedContext();

/** The sample, the battle on: credits to spend, nobody inside anything. */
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

const decide = (commander: PlaybookCommander, situation: Situation) =>
  commander.decide({ context, situation, memory: emptyMemory(), instructions: [] });
const of = <K extends CommanderOrder["kind"]>(orders: CommanderOrder[], kind: K) =>
  orders.filter((order): order is Extract<CommanderOrder, { kind: K }> => order.kind === kind);

describe("a unit type's reach", () => {
  it("comes from its mounts' weapons: the longest, the nearest it fires at, and whether over the hills", () => {
    expect(context.units.us_m270_mlrs_m270a2).toMatchObject({ rangeM: 2000, minRangeM: 200, indirect: true, deploys: true });
    expect(context.units.us_m1_abrams_sep_v2).toMatchObject({ rangeM: 700, minRangeM: 0, indirect: false, deploys: false });
    expect(context.units.rifle_squad).toMatchObject({ rangeM: null, indirect: false });
  });
});

describe("the playbook", () => {
  it("buys its opening first, then the mix where it is most below its share, and saves for what the mix wants", async () => {
    const plan = { name: "t", open: ["M1A2"], army: [{ name: "M2A4", share: 1 }, { role: "artillery", share: 1 }] };
    const situation = active(700);
    situation.own = [];
    situation.wallet!.units = 0;
    const { orders } = await decide(new PlaybookCommander(plan), situation);
    // the Abrams (320), then a Bradley (220); the MLRS (370) is next and can't be paid: it waits
    expect(of(orders, "confirm_purchase").map((order) => order.variant)).toEqual(["us_m1_abrams_sep_v2", "us_m2_bradley_ifv_m2a4"]);
    expect(() => PlanSchema.parse({ army: [] })).toThrow();
  });

  it("the army takes one objective at a time; in spread, one unit for each objective we don't hold", async () => {
    const situation = active(0);
    expect(frontOf(situation, true)!.id).toBe("crossroads");
    situation.objectives[0]!.owner = "us";
    expect(frontOf(situation, true)!.id).toBe("bridge");
    situation.objectives[0]!.capturing = "them";
    expect(frontOf(situation, true)!.id).toBe("crossroads");

    const fresh = active(0);
    const spread = new PlaybookCommander({ army: [{ role: "mbt", share: 1 }], push: { mode: "spread", attack: false } });
    const { orders } = await decide(spread, fresh);
    // (the supply truck and the MLRS go back to their own spots)
    const moves = of(orders, "move").filter((order) => fresh.objectives.some((objective) => objective.at.join() === order.goal.join()));
    // three objectives nobody holds, and more units than that: each gets some, none is left out
    expect(new Set(moves.map((order) => order.goal.join()))).toEqual(new Set(fresh.objectives.map((objective) => objective.at.join())));
    expect(of(orders, "attack_move")).toEqual([]);
  });

  it("artillery stands back from the objective, sets up there, and fires at the enemy seen nearest it", async () => {
    const commander = new PlaybookCommander({ army: [{ role: "mbt", share: 1 }] });
    const situation = active(0);
    const gun = situation.own.find((unit) => unit.kind === "us_m270_mlrs_m270a2")!;
    const first = await decide(commander, situation);
    const move = of(first.orders, "move").find((order) => order.units.includes(gun.id))!;
    const front = frontOf(situation, true)!;
    // 60% of its 2 km back from the objective, toward home (but on the map)
    expect(distance(move.goal, front.at)).toBeGreaterThan(500);
    expect(distance(move.goal, context.home)).toBeLessThan(distance(front.at, context.home));

    gun.at = move.goal;
    const second = await decide(commander, situation);
    expect(of(second.orders, "set_deployment")).toEqual([{ kind: "set_deployment", units: [gun.id], deployed: true }]);

    situation.enemies = [
      { id: 50, kind: "x", name: "far tank", category: "veh", cost: 300, at: [front.at[0], front.at[1] - 500] },
      { id: 51, kind: "x", name: "near tank", category: "veh", cost: 300, at: [front.at[0] + 20, front.at[1]] },
    ];
    const third = await decide(commander, situation);
    expect(of(third.orders, "attack")).toEqual([{ kind: "attack", units: [gun.id], target: { kind: "identified", id: 51 } }]);
    expect(third.rationale).toMatch(/fires at near tank/);
    // the same target: no new order
    expect(of((await decide(commander, situation)).orders, "attack")).toEqual([]);
  });

  it("air defence that must set up stands behind the front, sets up there, and packs up to follow a far move", async () => {
    // the Bradley as a Pantsir: air defence, set up to fire, 1.5 km
    const briefing = structuredClone(sampleBriefing) as unknown as {
      rules: { weapons?: Record<string, unknown>; catalog: { units: Record<string, Record<string, unknown>> }[] };
    };
    briefing.rules.weapons = { sam: { range_m: 1500, min_range_m: 50, trajectory: "direct", stationary: true } };
    const bradley = briefing.rules.catalog[0]!.units.us_m2_bradley_ifv_m2a4!;
    bradley.mounts = [{ weapons: ["sam"] }];
    bradley.capabilities = { ...(bradley.capabilities as object), deploy: { seconds: 5 } };
    bradley.roles = ["air_defense"];
    const shielded = buildBattleContext(BriefingSchema.parse(briefing));
    const commander = new PlaybookCommander({ army: [{ role: "mbt", share: 1 }], push: { mode: "spread" } });
    const situation = buildSituation(shielded, sampleView(1));
    Object.assign(situation, { phase: "active", offered: null });
    situation.wallet!.credits = 0;
    situation.wallet!.pending = [];
    situation.own = situation.own.filter((unit) => !unit.inside);
    const sam = situation.own.find((unit) => unit.kind === "us_m2_bradley_ifv_m2a4")!;
    const play = () => commander.decide({ context: shielded, situation, memory: emptyMemory(), instructions: [] });

    const first = await play();
    const move = of(first.orders, "move").find((order) => order.units.includes(sam.id))!;
    const front = frontOf(situation, true)!;
    expect(Math.round(distance(move.goal, front.at))).toBe(500);
    expect(distance(move.goal, shielded.home)).toBeLessThan(distance(front.at, shielded.home));
    // not sent with the army
    expect(of(first.orders, "attack_move").some((order) => order.units.includes(sam.id))).toBe(false);

    sam.at = move.goal;
    expect(of((await play()).orders, "set_deployment")).toEqual([{ kind: "set_deployment", units: [sam.id], deployed: true }]);
    expect(of((await play()).orders, "set_deployment")).toEqual([]);
  });

  it("recon as spotters: each past an objective toward the enemy, by plain move, holding its fire (once)", async () => {
    const commander = new PlaybookCommander({ army: [{ role: "mbt", share: 1 }], scout: { ahead: 300 } });
    const situation = active(0);
    const scout = situation.own.find((unit) => unit.kind === "us_force_recon_recon_patrol")!;
    const first = await decide(commander, situation);
    const move = of(first.orders, "move").find((order) => order.units.includes(scout.id))!;
    const nearest = [...situation.objectives].sort((a, b) => a.fromHome - b.fromHome)[0]!;
    expect(Math.round(distance(move.goal, nearest.at))).toBe(300);
    expect(distance(move.goal, context.enemyHome!)).toBeLessThan(distance(nearest.at, context.enemyHome!));
    expect(of(first.orders, "set_engagement")).toEqual([{ kind: "set_engagement", units: [scout.id], policy: "return_fire_only" }]);
    // it isn't in the army's moves, and it's told to hold fire only once
    expect(of(first.orders, "attack_move").some((order) => order.units.includes(scout.id))).toBe(false);
    expect(of((await decide(commander, situation)).orders, "set_engagement")).toEqual([]);
  });
});
