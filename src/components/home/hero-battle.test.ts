import { describe, expect, it } from "vitest";
import { COMMANDER_FEATURES, COMMANDER_OUTPUT_NAMES } from "@/lib/lite/commander";
import { DEFAULT_CONFIG, DEFAULT_REWARDS } from "@/lib/lite/defaults";
import { FIELD, seededRandom } from "@/lib/lite/map";
import { createMatch, createSlots, saveSlots } from "@/lib/lite/trainer";
import { TINY_SAVE_VERSION as LITE_SAVE_VERSION, type TinyLiteSave as LiteSave } from "@/schemas/entities/lite";
import {
  createHeroBattle,
  easeCamera,
  HERO_DURATION,
  HERO_LOG_LINES,
  HERO_MIN_SPAN,
  heroFrame,
  heroNetworksOf,
  heroTally,
  heroWinner,
  nextHeroSeed,
  orderLines,
  stanceWords,
} from "@/components/home/hero-battle";

/** A save of fresh networks for the default settings (what a trained one looks like, without the training) */
function freshSave(hidden = 8): LiteSave {
  const config = { ...DEFAULT_CONFIG, hidden };
  return { version: LITE_SAVE_VERSION, config, rewards: DEFAULT_REWARDS, generation: 12, slots: saveSlots(createSlots(config, seededRandom(5))), history: [] };
}

function playOut(seed: number) {
  const battle = createHeroBattle(seed);
  let shots = 0;
  while (!battle.world.over) {
    battle.advance();
    shots += battle.world.shots.length;
  }
  return { world: battle.world, shots };
}

describe("the home page's battle", () => {
  it("plays a whole battle in which both sides fight", () => {
    const { world, shots } = playOut(7);
    expect(world.time).toBeGreaterThan(0);
    expect(world.time).toBeLessThanOrEqual(HERO_DURATION + 1e-9);
    expect(shots).toBeGreaterThan(10);
    const tally = heroTally(world);
    expect(tally.left.blue + tally.left.red).toBeLessThan(tally.start.blue + tally.start.red);
  });

  it("plays with Armata's credits: both sides buy reinforcements, West's purchases logged (#667)", () => {
    const battle = createHeroBattle(7);
    expect(battle.world.economy).toBe(true);
    expect(heroTally(battle.world).credits).toEqual({ blue: 1000, red: 1000 });
    while (!battle.world.over) battle.advance();
    const sides = new Set(battle.world.bought.map((purchase) => purchase.side));
    expect(sides).toEqual(new Set(["blue", "red"]));
    for (const side of ["blue", "red"] as const) {
      const { log, commander, networks } = battle.sides[side];
      expect([commander, networks]).toEqual([null, null]);
      const buys = log.filter((line) => line.text.startsWith("Buy "));
      expect(buys.length).toBe(Math.min(battle.world.bought.filter((purchase) => purchase.side === side).length, HERO_LOG_LINES));
      expect(buys[0]!.text).toMatch(/^Buy .+ · \d+ cr$/);
    }
  });

  it("is the same battle for the same map", () => {
    const one = playOut(103);
    const two = playOut(103);
    expect(heroTally(two.world)).toEqual(heroTally(one.world));
    expect(two.world.score).toEqual(one.world.score);
    expect(heroWinner(two.world)).toBe(heroWinner(one.world));
  });

  it("names the winner: more destroyed than lost, else the zones held longer", () => {
    const { world } = playOut(7);
    const { left, start } = heroTally(world);
    const lostBlue = start.blue - left.blue;
    const lostRed = start.red - left.red;
    const expected = lostBlue !== lostRed ? (lostRed > lostBlue ? "blue" : "red") : world.score.blue === world.score.red ? null : world.score.blue > world.score.red ? "blue" : "red";
    expect(heroWinner(world)).toBe(expected);
  });

  it("never picks the map just played", () => {
    const sameEveryTime = () => 0.5;
    const first = nextHeroSeed(sameEveryTime);
    let calls = 0;
    const thenAnother = () => (calls++ === 0 ? 0.5 : 0.25);
    expect(nextHeroSeed(thenAnother, first)).not.toBe(first);
  });

  it("frames every unit still standing, inside the field", () => {
    const battle = createHeroBattle(7);
    for (let i = 0; i < 200; i += 1) battle.advance();
    const frame = heroFrame(battle.world);
    expect(frame.span).toBeGreaterThanOrEqual(HERO_MIN_SPAN);
    expect(frame.span).toBeLessThanOrEqual(FIELD);
    expect(frame.x - frame.span / 2).toBeGreaterThanOrEqual(0);
    expect(frame.z + frame.span / 2).toBeLessThanOrEqual(FIELD);
    for (const unit of battle.world.units) {
      if (!unit.alive || unit.reserve) continue;
      expect(Math.abs(unit.x - frame.x)).toBeLessThanOrEqual(frame.span / 2);
      expect(Math.abs(unit.z - frame.z)).toBeLessThanOrEqual(frame.span / 2);
    }
    expect(easeCamera(frame, { x: 0, z: 0, span: 0 }, 1)).toEqual({ x: 0, z: 0, span: 0 });
    expect(easeCamera(frame, { x: 0, z: 0, span: 0 }, 0)).toEqual(frame);
  });

  it("reads a save's networks only when it can play every one of them (#667)", () => {
    const save = freshSave();
    const networks = heroNetworksOf("G.12", save)!;
    expect(networks).toMatchObject({ name: "G.12", generation: 12 });
    expect(networks.config).toMatchObject({ duration: HERO_DURATION, fog: true, economy: true, opponent: "scripted" });
    expect(networks.brains.map((brain) => Array.from(brain))).toEqual(save.slots.map((slot) => slot.params));
    expect(heroNetworksOf("none", { ...save, slots: [] })).toBeNull();
    // a commander of another size than the settings say
    expect(heroNetworksOf("odd", { ...save, slots: save.slots.map((slot) => (slot.kind === "commander" ? { ...slot, params: [1, 2, 3] } : slot)) })).toBeNull();
  });

  it("plays West by a save's networks, logging its commander's orders and purchases and keeping what its network carried (#667)", () => {
    const networks = heroNetworksOf("G.12", freshSave())!;
    const battle = createHeroBattle(11, networks);
    expect(battle.sides.red).toMatchObject({ networks: null, commander: null });
    expect(battle.sides.blue.commander).toMatchObject({ hidden: 8, features: COMMANDER_FEATURES, outputs: COMMANDER_OUTPUT_NAMES, activity: null });
    battle.advance();
    const activity = battle.sides.blue.commander!.activity!;
    expect(activity.input.length).toBe(COMMANDER_FEATURES.length);
    expect(activity.hidden.length).toBe(8);
    expect(activity.output.length).toBe(COMMANDER_OUTPUT_NAMES.length);
    // the first decision: an order for every kind West fields
    const first = battle.sides.blue.log.filter((line) => line.time === 0 && line.text.includes("→"));
    expect(first.length).toBe(5);
    expect(first[0]!.text).toMatch(/^Squads → [ABC] · (attack|balanced|survival) [+−]\d\.\d$/);
    while (!battle.world.over) battle.advance();
    const times = battle.sides.blue.log.map((line) => line.time);
    expect(times).toEqual([...times].sort((a, b) => a - b));
    // the same map and networks: the same battle
    const again = createHeroBattle(11, networks);
    while (!again.world.over) again.advance();
    expect(again.sides.blue.log).toEqual(battle.sides.blue.log);
    expect(heroTally(again.world)).toEqual(heroTally(battle.world));
    // the battle a /lite match plays with these networks against East's rules
    const match = createMatch(networks.config, networks.rewards, networks.brains, 11, 11, null);
    while (!match.world.over) match.advance();
    expect(heroTally(match.world)).toEqual(heroTally(battle.world));
    expect(match.world.score).toEqual(battle.world.score);
  });

  it("plays two saves against each other, each with its own size and roster, each commander logged apart (#669)", () => {
    const west = heroNetworksOf("G.12", freshSave(8))!;
    const eastSave = freshSave(6);
    const roster = { infantry: 2, tank: 3, helicopter: 0, transport: 1, artillery: 1 };
    const config = { ...eastSave.config, blue: roster };
    const east = heroNetworksOf("K.3", { ...eastSave, config, generation: 3, slots: saveSlots(createSlots(config, seededRandom(9))) })!;
    const battle = createHeroBattle(21, west, east);
    expect(battle.world.roster).toEqual({ blue: 10, red: 7 });
    expect(battle.sides.red.commander).toMatchObject({ hidden: 6 });
    battle.advance();
    expect(battle.sides.blue.commander!.activity!.hidden.length).toBe(8);
    expect(battle.sides.red.commander!.activity!.hidden.length).toBe(6);
    // East fields no helicopters: no order for them
    const firstRed = battle.sides.red.log.filter((line) => line.text.includes("→"));
    expect(firstRed.length).toBe(4);
    expect(firstRed.some((line) => line.text.startsWith("Helos"))).toBe(false);
    let shots = 0;
    while (!battle.world.over) {
      battle.advance();
      shots += battle.world.shots.length;
    }
    expect(shots).toBeGreaterThan(10);
    // East's rules side: a save against the rules on the East side plays too
    const flipped = createHeroBattle(21, null, east);
    expect(flipped.sides.blue.commander).toBeNull();
    for (let i = 0; i < 50; i += 1) flipped.advance();
    expect(flipped.sides.red.commander!.activity).not.toBeNull();
  });

  it("logs an order when its zone changes or its stance moves to another band", () => {
    const fielded = new Set(["tank", "infantry"] as const);
    const before = [
      { zone: 0, stance: 0.5 },
      { zone: 1, stance: 0.1 },
      { zone: 2, stance: 0 },
      { zone: 0, stance: 0 },
      { zone: 0, stance: 0 },
    ];
    expect(orderLines(null, before, fielded)).toEqual(["Squads → A · attack +0.5", "Tanks → B · balanced +0.1"]);
    const after = before.map((order) => ({ ...order }));
    after[0]!.stance = 0.9; // still attack
    after[1]!.stance = -0.6; // now survival
    after[2]!.zone = 0; // helicopters: not fielded
    expect(orderLines(before, after, fielded)).toEqual(["Tanks → B · survival −0.6"]);
    expect(stanceWords(-0.04)).toBe("balanced +0.0");
    expect(stanceWords(-0.26)).toBe("survival −0.3");
  });
});
