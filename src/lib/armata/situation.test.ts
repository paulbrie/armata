import { describe, expect, it } from "vitest";
import { BriefingSchema } from "@/schemas/armata/briefing";
import { buildBattleContext, buildSituation, snapshotOf } from "@/lib/armata/situation";
import { sampleBriefing, sampleContext, sampleView } from "@/lib/armata/fixtures";

describe("buildBattleContext", () => {
  const context = sampleContext();

  it("finds this seat, its side's entry and the enemy's", () => {
    expect(context.me).toEqual({ index: 0, id: "blue-1", side: "blue", faction: "us" });
    expect(context.enemySide).toBe("red");
    expect(context.home).toEqual([1000, 1490]);
    expect(context.enemyHome).toEqual([1000, 10]);
    expect(context.objectives.map((objective) => objective.id)).toEqual(["crossroads", "bridge", "hill"]);
    expect(context.rules).toMatchObject({ ordersPerS: 8, captureS: 30, maxUnits: 30, noteMaxBytes: 280 });
  });

  it("lists every seat of a 2v2 with who is who and where each one's units enter", () => {
    const twoVsTwo = buildBattleContext(
      BriefingSchema.parse({
        ...sampleBriefing,
        you: 1,
        players: [
          { id: "blue-1", side: "blue", faction: "us", controller: "human" },
          { id: "blue-2", side: "blue", faction: "us", controller: "active_ai" },
          { id: "red-1", side: "red", faction: "eastern", controller: "active_ai" },
          { id: "red-2", side: "red", faction: "eastern", controller: "human" },
        ],
        sites: {
          ...sampleBriefing.sites,
          entries: [
            { side: "blue", center: [500, 1490] },
            { side: "blue", center: [1500, 1490] },
            { side: "red", center: [500, 10] },
            { side: "red", center: [1500, 10] },
          ],
        },
        lanes: [
          { side: "blue", lane: 0, holder: "blue-1" },
          { side: "blue", lane: 1, holder: "blue-2" },
          { side: "red", lane: 0, holder: "red-1" },
          { side: "red", lane: 1, holder: "red-2" },
        ],
      }),
    );
    expect(twoVsTwo.players.map((player) => [player.id, player.relation, player.entry])).toEqual([
      ["blue-1", "ally", [500, 1490]],
      ["blue-2", "you", [1500, 1490]],
      ["red-1", "enemy", [500, 10]],
      ["red-2", "enemy", [1500, 10]],
    ]);
    expect(twoVsTwo.home).toEqual([1500, 1490]);
  });

  it("lists what this faction sells, cheapest first, without planned units or other factions'", () => {
    const keys = context.shop.map((item) => item.key);
    expect(keys[0]).toBe("us_army_scouts_light_patrol");
    expect(keys).toContain("rifle_squad");
    expect(keys).not.toContain("us_future_unit");
    expect(keys).not.toContain("eastern_rifle_squad");
    expect(context.shop.map((item) => item.cost)).toEqual([...context.shop.map((item) => item.cost)].sort((a, b) => a - b));
    expect(context.shop.find((item) => item.key === "us_m2_bradley_ifv_m2a4")?.seats).toBe(8);
  });

  it("knows every catalog unit, the enemy's too (to name what it sees)", () => {
    expect(context.units.eastern_rifle_squad).toMatchObject({ name: "Motor Rifle Squad", category: "inf", squadSize: 8 });
    expect(context.units.us_m270_mlrs_m270a2).toMatchObject({ maxHp: 125, squadSize: null });
    // how far each sees the ground (#418), when the catalog says
    expect(context.units.us_army_scouts_light_patrol?.sightM).toBe(750);
    expect(context.units.us_m270_mlrs_m270a2?.sightM).toBeNull();
  });

  it("refuses a briefing whose `you` is no player", () => {
    expect(() => buildBattleContext(BriefingSchema.parse({ ...sampleBriefing, you: 5 }))).toThrow(/not a player/);
  });
});

describe("buildSituation", () => {
  const context = sampleContext();
  const situation = buildSituation(context, sampleView(1));

  it("tells time, phase and the wallet", () => {
    expect(situation).toMatchObject({ tick: 114, timeS: 11.4, phase: "preparation", preparationRemainingS: 3596, result: null });
    expect(situation.wallet).toEqual({
      credits: 80,
      incomePerMinute: 200,
      units: 11,
      cap: 30,
      pending: [{ id: 0, kind: "rifle_squad", to: [1000, 1450] }],
    });
    expect(situation.offered).toEqual([
      { kind: "us_army_scouts_light_patrol", carrier: null },
      { kind: "rifle_squad", carrier: "us_m2_bradley_ifv_m2a4" },
    ]);
  });

  it("summarizes own units: names, health in %, soldiers, orders, hosts", () => {
    expect(situation.own).toHaveLength(9);
    const squad = situation.own.find((unit) => unit.id === 0)!;
    expect(squad).toMatchObject({ name: "Rifle Squad", category: "inf", soldiers: "8/8", health: 77, inside: "entering building 147" });
    expect(squad.order).toBe("garrison → [965, 1270]");
    const mover = situation.own.find((unit) => unit.id === 3)!;
    expect(mover.order).toBe("move → [1000, 1325] (+1 queued)");
    const bradley = situation.own.find((unit) => unit.id === 2)!;
    expect(bradley).toMatchObject({ name: "M2A4 Bradley", health: 100, smoke: 1 });
    expect(bradley.soldiers).toBeUndefined();
    expect(situation.own.find((unit) => unit.id === 8)?.holdingFire).toBe(true);
  });

  it("names identified enemies and ages contacts", () => {
    expect(situation.enemies[0]).toEqual({
      id: 1,
      kind: "eastern_rifle_squad",
      name: "Motor Rifle Squad",
      category: "inf",
      cost: 90,
      at: [1502, 150],
    });
    expect(situation.contacts).toEqual([
      { id: 1, at: [779, 128], radius: 50, kind: null, source: "radar", ageS: 0 },
      { id: 2, at: [310, 706], radius: 12, kind: null, source: "firing", ageS: 1 },
    ]);
  });

  it("measures objectives from our entry and leaves our own note out", () => {
    expect(situation.objectives[0]).toEqual({
      id: "crossroads",
      at: [888, 900],
      owner: null,
      capturing: null,
      progress: 0,
      contested: false,
      fromHome: 601,
    });
    expect(situation.notes).toEqual([]);
  });

  it("speaks us/them from the seat's side (scores, owners, result)", () => {
    const view = sampleView(1);
    view.skirmish!.scores = [3, 7];
    view.skirmish!.objectives[0]!.owner = "red";
    view.skirmish!.result = "red";
    const blue = buildSituation(context, view);
    expect(blue.scores).toEqual({ us: 3, them: 7 });
    expect(blue.objectives[0]!.owner).toBe("them");
    expect(blue.result).toBe("lost");

    const red = buildSituation(sampleContext({ you: 1 }), view);
    expect(red.scores).toEqual({ us: 7, them: 3 });
    expect(red.objectives[0]!.owner).toBe("us");
    expect(red.result).toBe("won");
    // the Blue seat's units are no one Red commands
    expect(red.own).toHaveLength(0);
  });

  it("gives the feed its numbers", () => {
    expect(snapshotOf(situation)).toEqual({
      phase: "preparation",
      timeS: 11.4,
      credits: 80,
      ownUnits: 9,
      pending: 1,
      enemies: 4,
      contacts: 2,
      objectives: { us: 0, them: 0, neutral: 3 },
      scores: { us: 0, them: 0 },
    });
  });
});
