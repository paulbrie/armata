import { describe, expect, it } from "vitest";
import type { WireOrder } from "@/schemas/armata/orders";
import { PlainViewSchema } from "@/schemas/armata/view";
import { BriefingSchema } from "@/schemas/armata/briefing";
import { buildBattleContext } from "@/lib/armata/situation";
import { killsOf } from "@/lib/armata/sim/frames";
import { NO_COVER } from "../armata/cover";
import { playArmataMatch } from "../armata/match";
import { ARMATA_LAYOUT } from "../armata/trainer";
import { DEFAULT_CONFIG, DEFAULT_REWARDS } from "../defaults";
import { seededRandom } from "../map";
import { createSlots } from "../trainer";
import { BOUNTY, liteBonusOf, liteBriefingOf, LiteSimGame } from "./engine";
import { liteBriefing } from "./briefing.test-helper";

const HZ = 30;
/** a game with both players seated (no built-in AI), unless `ai` */
const gameOf = (ai = false) => new LiteSimGame({ briefing: liteBriefing, cover: NO_COVER, seed: 7, duel: !ai });
const view = (game: LiteSimGame, side = "blue") => PlainViewSchema.parse(game.view(side));
const credits = (game: LiteSimGame, side = "blue") => view(game, side).skirmish!.players[0]!.credits;
const order = (game: LiteSimGame, player: string, value: Record<string, unknown>) => game.step([{ player, order: value as WireOrder }], 1);
const seconds = (game: LiteSimGame, s: number) => game.run(Math.round(s * HZ));
const fight = (game: LiteSimGame) => order(game, "blue-1", { kind: "ready" }).then(() => order(game, "red-1", { kind: "ready" }));

describe("Lite Sim's money", () => {
  it("starts with starting_minutes of income, earns only once the fighting starts", async () => {
    const game = gameOf();
    expect(credits(game)).toBe(1000);
    seconds(game, 30);
    expect(credits(game)).toBe(1000);
    await fight(game);
    seconds(game, 30);
    expect(credits(game)).toBe(1100);
  });

  it("refuses a squad on foot, what it can't pay and past the cap; a squad aboard its carrier is sold", async () => {
    const game = gameOf();
    const ack = async (value: Record<string, unknown>) => (await order(game, "blue-1", value)).acks[0]!.ack.error?.reason ?? null;
    expect(await ack({ kind: "confirm_purchase", variant: "rifle_squad", carrier: null, destination: [900, 900] })).toBe("not_offered");
    expect(await ack({ kind: "confirm_purchase", variant: "eastern_type_15_ztq_15_light_tank", carrier: null })).toBe("not_offered");
    expect(await ack({ kind: "confirm_purchase", variant: "rifle_squad", carrier: "us_m2_bradley_ifv_m2a4", destination: [900, 900] })).toBeNull();
    expect(credits(game)).toBe(1000 - 90 - 220);
    expect(await ack({ kind: "confirm_purchase", variant: "us_m1_abrams_sep_v3_trophy", carrier: null })).toBeNull();
    expect(await ack({ kind: "confirm_purchase", variant: "us_m1_abrams_sep_v3_trophy", carrier: null })).toBe("insufficient_credits");
    expect(view(game).skirmish!.players[0]!.pending).toHaveLength(2);
  });

  it("brings purchases in at the side's entry once the fighting starts, and sends them to their destination", async () => {
    const game = gameOf();
    await order(game, "blue-1", { kind: "confirm_purchase", variant: "rifle_squad", carrier: "us_m2_bradley_ifv_m2a4", destination: [900, 1200] });
    seconds(game, 10);
    expect(view(game).own).toHaveLength(0);
    await fight(game);
    seconds(game, 5);
    const own = view(game).own;
    const carrier = own.find((unit) => unit.kind === "us_m2_bradley_ifv_m2a4")!;
    const squad = own.find((unit) => unit.kind === "rifle_squad")!;
    expect(squad.hold).toEqual({ host: { id: carrier.id, kind: "us_m2_bradley_ifv_m2a4" }, phase: "inside" });
    expect(carrier.goal).toEqual([900, 1200]);
    expect(squad.memberHp).toEqual(new Array(8).fill(100));
    seconds(game, 60);
    expect(Math.hypot(carrier.position[0] - 1000, carrier.position[1] - 1490)).toBeLessThan(100);
    expect(Math.hypot(view(game).own.find((unit) => unit.id === carrier.id)!.position[0] - 900, view(game).own.find((unit) => unit.id === carrier.id)!.position[1] - 1200)).toBeLessThan(1);
  });

  it("pays back half a resold unit's price, its squad's too, and its report lists each refund with what it returned (#769)", async () => {
    const game = gameOf();
    await fight(game);
    const carrier = game.place(0, "us_m2_bradley_ifv_m2a4", [1000, 1400]);
    const squad = game.place(0, "rifle_squad", [1000, 1400]);
    squad.hold = { host: { id: carrier.id, kind: carrier.kind.key }, phase: "inside" };
    const start = credits(game);
    await order(game, "blue-1", { kind: "refund", units: [carrier.id] });
    // (and a tick's income)
    expect(credits(game) - start).toBeGreaterThanOrEqual((220 + 90) / 2);
    expect(credits(game) - start).toBeLessThanOrEqual((220 + 90) / 2 + 1);
    expect(game.units).toHaveLength(0);
    for (const objective of liteBriefing.sites.objectives) game.place(1, "eastern_type_15_ztq_15_light_tank", objective.center as [number, number]);
    await game.step([], 21 * HZ);
    const events = (game.view("blue") as { skirmish: { report: { events: { kind: string; unitId: number; amount: number }[] } } }).skirmish.report.events;
    expect(events.filter((event) => event.kind === "refund")).toEqual([
      expect.objectContaining({ unitId: carrier.id, amount: 110 }),
      expect.objectContaining({ unitId: squad.id, amount: 45 }),
    ]);
  });
});

describe("Lite Sim's zones", () => {
  it("are taken by a ground unit alone in them in capture_s, and score victory_score / (majority_s × 2) a second", async () => {
    const game = gameOf();
    await fight(game);
    game.place(0, "us_m2_bradley_ifv_m2a4", [887.75, 900]);
    seconds(game, 10);
    expect(view(game).skirmish!.objectives[0]).toMatchObject({ id: "crossroads", owner: null, capturing: "blue" });
    seconds(game, 10.5);
    expect(view(game).skirmish!.objectives[0]!.owner).toBe("blue");
    const before = view(game).skirmish!.scores![0];
    seconds(game, 36);
    expect(view(game).skirmish!.scores![0] - before).toBeCloseTo((36 * 1000) / (1800 * 2), 0);
  });

  it("aren't taken by a jet, and holding them all with no enemy in one ends the match", async () => {
    const game = gameOf();
    await fight(game);
    game.place(0, "f_16c_block_50", [887.75, 900]);
    seconds(game, 25);
    expect(view(game).skirmish!.objectives[0]!.owner).toBeNull();
    for (const objective of liteBriefing.sites.objectives) game.place(0, "us_m2_bradley_ifv_m2a4", objective.center as [number, number]);
    const stepped = await game.step([], 21 * HZ);
    expect(stepped.finished).toBe(true);
    expect(view(game).skirmish!.result).toBe("blue");
  });
});

describe("Lite Sim's fire", () => {
  it("an Abrams destroys a ZTQ-15 head on; its side earns the bounty; the report comes only once the match is over", async () => {
    const game = gameOf();
    await fight(game);
    const tank = game.place(0, "us_m1_abrams_sep_v3_trophy", [1000, 1000]);
    // (within the Abrams' sight of a ZTQ-15 standing still: 350 m less for its smaller outline; the ZTQ's gun can't hurt it head on, so it doesn't fire and show itself)
    const enemy = game.place(1, "eastern_type_15_ztq_15_light_tank", [1000, 750]);
    expect(Math.abs(enemy.heading - Math.PI / 2)).toBeLessThan(0.01); // facing blue's entry, below it
    const start = credits(game);
    seconds(game, 60);
    expect(game.units.some((unit) => unit.id === enemy.id)).toBe(false);
    expect(game.units.some((unit) => unit.id === tank.id)).toBe(true);
    expect(credits(game) - start).toBe(Math.floor(200 * BOUNTY) + 200);
    const context = buildBattleContext(BriefingSchema.parse(liteBriefing));
    expect(killsOf(context, game.view("blue"))).toEqual([]);
    for (const objective of liteBriefing.sites.objectives) game.place(0, "us_m2_bradley_ifv_m2a4", objective.center as [number, number]);
    await game.step([], 21 * HZ);
    expect(killsOf(context, game.view("blue"))).toEqual([expect.objectContaining({ victim: { side: "red", id: enemy.id, kind: "eastern_type_15_ztq_15_light_tank" }, killer: { side: "blue", id: tank.id, kind: "us_m1_abrams_sep_v3_trophy" } })]);
  });

  it("a ZTQ-15's gun doesn't get through an Abrams' front", async () => {
    const game = gameOf();
    await fight(game);
    const tank = game.place(0, "us_m1_abrams_sep_v3_trophy", [1000, 1000]);
    tank.heading = -Math.PI / 2; // facing up the map, at it
    game.place(1, "eastern_type_15_ztq_15_light_tank", [1000, 700]);
    tank.ammo = tank.ammo.map(() => 0); // ours doesn't fire back
    seconds(game, 30);
    expect(tank.hp).toBe(200);
  });

  it("a rifle squad can't hurt a jet; air defence can", async () => {
    const game = gameOf();
    await fight(game);
    const jet = game.place(1, "f_16c_block_50", [1000, 1000]);
    jet.goal = [1000, 1000];
    game.place(0, "rifle_squad", [1000, 1100]);
    seconds(game, 20);
    expect(jet.hp).toBe(120);
    game.place(0, "us_stryker_m_shorad_gun_and_missile_air_defense_vehicle", [1000, 1200]);
    seconds(game, 120);
    expect(game.units.some((unit) => unit.id === jet.id)).toBe(false);
  });
});

describe("Lite Sim's jets", () => {
  it("arrive ~10 s after they're bought, circle their spot, withdraw with 6 s of fuel left and leave (not a kill)", async () => {
    const game = gameOf();
    await fight(game);
    await order(game, "blue-1", { kind: "confirm_purchase", variant: "f_16c_block_50", carrier: null, destination: [900, 900] });
    seconds(game, 9);
    expect(view(game).own).toHaveLength(0);
    seconds(game, 3);
    const jet = view(game).own[0]!;
    expect(jet).toMatchObject({ kind: "f_16c_block_50", withdrawing: false });
    seconds(game, 60);
    const circling = view(game).own[0]!;
    expect(Math.hypot(circling.position[0] - 900, circling.position[1] - 900)).toBeLessThan(700);
    seconds(game, 115);
    expect(view(game).own[0]?.withdrawing).toBe(true);
    seconds(game, 30);
    expect(view(game).own).toHaveLength(0);
  });
});

describe("Lite Sim's East", () => {
  it("buys with its credits and goes for the zones", async () => {
    const game = gameOf(true);
    await order(game, "blue-1", { kind: "ready" });
    seconds(game, 120);
    const red = view(game, "red");
    expect(red.own.length).toBeGreaterThan(3);
    expect(red.own.some((unit) => unit.goal !== null || unit.hold !== null)).toBe(true);
    seconds(game, 240);
    expect(view(game).skirmish!.objectives.some((objective) => objective.owner === "red")).toBe(true);
  });
});

describe("a match on Lite Sim", () => {
  it("is played by lite's seat as on Armata, and the same networks on the same map play the same battle", async () => {
    const context = buildBattleContext(BriefingSchema.parse(liteBriefing));
    const config = { ...DEFAULT_CONFIG, hidden: 8 };
    const brains = createSlots(config, seededRandom(3), undefined, ARMATA_LAYOUT).map((slot) => slot.params);
    const play = () =>
      playArmataMatch({
        game: new LiteSimGame({ briefing: liteBriefing, cover: NO_COVER, seed: 11 }),
        blue: { context, player: "blue-1", brains },
        red: null,
        hidden: config.hidden,
        rewards: DEFAULT_REWARDS,
        duration: 240,
      });
    const first = await play();
    const second = await play();
    expect(Object.values(first.bought).reduce((sum, count) => sum + count, 0)).toBeGreaterThan(0);
    expect(second).toEqual(first);
  });
});

describe("Lite Sim's map", () => {
  it("is read from the scenario (the tab's briefing is trimmed): its catalogue, its rules and the AI's income bonus", async () => {
    const { players, map, rules, match_rules, sites } = liteBriefing;
    const scenario = { players, map, rules, skirmish: { rules: { ...match_rules, ai_income_bonus_percent: 30 }, sites }, units: [] };
    const briefing = liteBriefingOf(JSON.parse(JSON.stringify(scenario)));
    expect(liteBonusOf(briefing)).toBe(30);
    const game = new LiteSimGame({ briefing, cover: NO_COVER, seed: 1, duel: true });
    expect(game.kind("rifle_squad")).toMatchObject({ soldiers: 8, hp: 536 });
    expect(game.kind("us_m1_abrams_sep_v3_trophy")?.armour.front).toBe(400);
    expect(game.kind("us_m1_abrams_sep_v3_trophy")?.weapons.map((weapon) => weapon.name)).toEqual(["AP Shell", "HMG"]);
  });
});

