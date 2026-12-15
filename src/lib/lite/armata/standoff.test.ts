import { describe, expect, it } from "vitest";
import { BriefingSchema } from "@/schemas/armata/briefing";
import { RewardWeightsSchema } from "@/schemas/entities/lite";
import { buildBattleContext } from "@/lib/armata/situation";
import { sampleBriefing } from "@/lib/armata/fixtures/briefing";
import { forward, paramCount } from "../brain";
import { DEFAULT_CONFIG, DEFAULT_REWARDS } from "../defaults";
import { gaussian, seededRandom } from "../map";
import type { RewardWeights } from "../sim";
import { createSlots } from "../trainer";
import { FakeArmata, fakeContext } from "./fake-armata.test-helper";
import { appliesTo, weightsFor } from "./kind-rewards";
import { ARMATA_KINDS as KINDS, type ArmataKind } from "./kinds";
import { playArmataMatch } from "./match";
import type { SeatScript } from "./seat";
import { meanTally, reachAgainst, standoffOf, UNKNOWN_REACH_M } from "./standoff";
import { ARMATA_LAYOUT } from "./trainer";
import { ARMATA_UNIT_NET, INTENTS, type UnitIntent } from "./unit-net";

/** The rewards a training kept from before the standoff (#930): `steady` per second, no `exposed`, no `fire`, no kind's own. */
const BEFORE: RewardWeights = { ...DEFAULT_REWARDS, steady: 0.5, exposed: 0, fire: 0, byKind: {} };

/** A side played by rules: a commander that buys nothing, each kind's units the intent given (the "aim" outputs 0: the nearest). */
function plays(intents: Partial<Record<ArmataKind, UnitIntent>>): SeatScript {
  return {
    name: "standoff test",
    commander: (_input, out) => void out.fill(0),
    unit(kind, _input, out) {
      out.fill(0);
      out[INTENTS.indexOf(intents[kind] ?? "hold")] = 1;
    },
  };
}

const HOWITZER = "us_m109_paladin_m109a7";
const SPOTTER = "us_stryker_m_shorad_gun_and_missile_air_defense_vehicle";
const T90 = "eastern_t_90_t_90m_proryv";

/**
 * Two minutes of battle on the fake game: East's units stand where they're put and never fire; ours are put in place
 * (no credits: nothing bought). The artillery's reward and tally, the match drawn (no match-won pay for anyone).
 */
async function battle(
  place: (game: FakeArmata) => void,
  intents: Partial<Record<ArmataKind, UnitIntent>>,
  rewards: RewardWeights = DEFAULT_REWARDS,
) {
  const game = new FakeArmata([]);
  game.credits = 0;
  place(game);
  const result = await playArmataMatch({ game, blue: { context: fakeContext(0, true), player: "blue-1", brains: [], script: plays(intents) }, red: null, hidden: 4, rewards, duration: 120 });
  expect(result.outcome).toBe("draw");
  return { result, artillery: result.rewards[KINDS.indexOf("artillery")]!, tally: result.tally!.artillery };
}

/** A howitzer of ours at `at` with `rounds` left (`wastes`: it fires them at nothing, whatever it's told). */
function howitzer(game: FakeArmata, at: [number, number], rounds = 24, wastes = false) {
  const gun = game.spawn("blue", 0, HOWITZER, at);
  gun.rounds = rounds;
  gun.wastes = wastes;
  return gun;
}

describe("the standoff (#930): what a round and a position are worth", () => {
  it("pays a round in full from 900 m to the nearest enemy ground unit, a quarter at 450 m or nearer", () => {
    expect(standoffOf(1200)).toBe(1);
    expect(standoffOf(900)).toBe(1);
    expect(standoffOf(600)).toBeCloseTo(0.5);
    expect(standoffOf(450)).toBeCloseTo(0.25);
    expect(standoffOf(100)).toBe(0.25);
    expect(standoffOf(Infinity)).toBe(1);
  });

  it("reads an enemy's reach against the ground from its weapons: what hits only aircraft reaches nothing, a squad its soldiers'", () => {
    const context = fakeContext(0, true);
    // a T-90: its gun to 700 m against squads, its missile to 900 m against vehicles
    expect(context.units[T90]!.groundReachM).toEqual({ infantry: 700, vehicle: 900 });
    expect(reachAgainst(context.units[T90], "vehicle")).toBe(900);
    // a Pantsir's missiles reach 1,500 m, but only what flies
    expect(context.units["eastern_pantsir_pantsir_sm"]!.rangeM).toBe(1500);
    expect(context.units["eastern_pantsir_pantsir_sm"]!.groundReachM).toEqual({ infantry: 0, vehicle: 0 });
    // an unarmed truck: none
    expect(context.units["eastern_ural_4320_general_resupply"]!.groundReachM).toEqual({ infantry: 0, vehicle: 0 });
    // a squad whose soldiers the briefing doesn't list: not said, East's longest direct fire
    expect(context.units["eastern_rifle_squad"]!.groundReachM).toBeNull();
    expect(reachAgainst(context.units["eastern_rifle_squad"], "vehicle")).toBe(UNKNOWN_REACH_M);
    // its soldiers listed: the longest of theirs (a Kornet against vehicles, rifles against squads)
    const briefing = structuredClone(sampleBriefing) as unknown as { rules: { catalog: Record<string, unknown>[]; weapons?: unknown } };
    briefing.rules.catalog[0]!.soldiers = {
      leader: { mounts: [{ weapons: ["ak"] }] },
      rifleman: { mounts: [{ weapons: ["ak"] }] },
      gunner: { mounts: [{ weapons: ["ak"] }] },
      at: { mounts: [{ weapons: ["ak"] }, { weapons: [{ row: "kornet" }] }] },
    };
    briefing.rules.weapons = {
      ak: { range_m: 300, targets: { ground: { range_m: 300, classes: ["infantry", "vehicle"] }, low_air: { range_m: 150 } } },
      kornet: { range_m: 900, targets: { ground: { range_m: 900, classes: ["vehicle"] } } },
    };
    const squads = buildBattleContext(BriefingSchema.parse(briefing));
    expect(squads.units["eastern_rifle_squad"]!.groundReachM).toEqual({ infantry: 300, vehicle: 900 });
  });

  it("counts a battle's mean by kind, the kinds with anything counted", () => {
    const one = { artillery: { fired: 20, aimed: 18, exposedS: 30, lost: 1 } };
    const two = { artillery: { fired: 10, aimed: 10, exposedS: 0, lost: 0 }, supply: { fired: 0, aimed: 0, exposedS: 0, lost: 0 } };
    expect(meanTally([one, two, undefined])).toEqual({ artillery: { fired: 15, aimed: 14, exposedS: 15, lost: 0.5 } });
    expect(meanTally([])).toEqual({});
  });
});

describe("the standoff's rewards (#930): a new training's, and a save's own", () => {
  it("pays a new training's howitzer per round and charges the support kinds for standing in reach, with none of take or support", () => {
    expect(DEFAULT_REWARDS).toMatchObject({ steady: 0, exposed: -0.25, fire: 2.5 });
    expect(weightsFor(DEFAULT_REWARDS, "artillery")).toMatchObject({ take: 0, support: 0, loiter: 0, cover: 0.1, fire: 2.5, exposed: -0.25 });
    expect(weightsFor(DEFAULT_REWARDS, "supply")).toMatchObject({ take: 0, support: 0, cover: 0.3, loiter: -0.1 });
    // the fighting kinds as before
    expect(weightsFor(DEFAULT_REWARDS, "tank")).toMatchObject({ take: 0.5, support: 0.2, cover: 0.3, loiter: -0.1 });
    expect(KINDS.filter((kind) => appliesTo("exposed", kind))).toEqual(["artillery", "airDefense", "supply"]);
    expect(KINDS.filter((kind) => appliesTo("fire", kind))).toEqual(["artillery"]);
  });

  it("leaves a save's rewards as it trained with them: the new terms off, its steady, its own kinds' weights or none", () => {
    // a save from before (G.2's, #930's): every weight it had, no `exposed`, no `fire`, no `byKind`
    const saved: Record<string, unknown> = { ...DEFAULT_REWARDS, steady: 0.5, armourKill: 20 };
    delete saved.exposed;
    delete saved.fire;
    delete saved.byKind;
    const read = RewardWeightsSchema.parse(saved);
    expect(read).toMatchObject({ steady: 0.5, exposed: 0, fire: 0, armourKill: 20 });
    expect(read.byKind).toBeUndefined();
    expect(weightsFor(read, "artillery")).toMatchObject({ take: 0.5, support: 0.2, loiter: -0.1, cover: 0.3 });
    // one with its own kinds' weights keeps them
    expect(RewardWeightsSchema.parse({ ...saved, byKind: { tank: { death: -5 } } }).byKind).toEqual({ tank: { death: -5 } });
    // `lite:train --from <save> --set '{"rewards":…}'`: the standoff's over a save's (its byKind replaced whole)
    const set = { steady: 0, exposed: -0.25, fire: 2.5, byKind: DEFAULT_REWARDS.byKind };
    const resumed = RewardWeightsSchema.parse({ ...read, ...set });
    expect(weightsFor(resumed, "artillery")).toMatchObject({ take: 0, support: 0, loiter: 0, cover: 0.1, steady: 0, fire: 2.5, exposed: -0.25, armourKill: 20 });
    expect(weightsFor(resumed, "supply")).toMatchObject({ take: 0, support: 0 });
  });

  it("plays a kept network exactly as before: the two inputs added at the end read with zero weights", () => {
    const hidden = 16;
    const before = { inputs: ARMATA_UNIT_NET.inputs - 2, outputs: ARMATA_UNIT_NET.outputs };
    const random = seededRandom(930);
    const kept = Array.from({ length: paramCount(hidden, before) }, () => gaussian(random));
    // loaded as every save is (a training's, a duel's, a pool's, an agent's: `createSlots` / `rivalsFrom`)
    const slots = createSlots({ ...DEFAULT_CONFIG, hidden }, random, [{ kind: "reserve", params: kept }], ARMATA_LAYOUT);
    const now = slots[0]!.params;
    expect(now.length).toBe(paramCount(hidden, ARMATA_UNIT_NET));
    const old = Float32Array.from(kept);
    const scratch = new Float32Array(hidden);
    for (let state = 0; state < 200; state += 1) {
      const input = Float32Array.from({ length: before.inputs }, (_, i) => (i === 0 ? 1 : gaussian(random)));
      const was = new Float32Array(before.outputs);
      forward(old, hidden, input, scratch, was);
      // the same state, with what the new inputs read: the nearest ground enemy (km) and in its reach
      const added = Float32Array.from([...input, Math.abs(gaussian(random)), state % 2]);
      const is = new Float32Array(before.outputs);
      forward(now, hidden, added, scratch, is);
      expect(Array.from(is)).toEqual(Array.from(was));
    }
  });
});

describe("the standoff in a battle (#930): nothing pays for the wrong thing", () => {
  it("pays a howitzer per round at a target in reach, in full from 900 m, unexposed", async () => {
    const { artillery, tally, result } = await battle(
      (game) => {
        game.spawn("red", 1, T90, [1000, 300]);
        // a spotter 600 m from it (the fake identifies within 800 m), the howitzer 1,000 m off
        game.spawn("blue", 0, SPOTTER, [1000, 900]);
        howitzer(game, [1000, 1300]);
      },
      { artillery: "engage" },
    );
    expect(tally.aimed).toBeGreaterThanOrEqual(20);
    expect(tally.fired).toBe(tally.aimed);
    expect(tally.exposedS).toBe(0);
    expect(artillery).toBeCloseTo(2.5 * tally.aimed, 6);
    // the spotter stood in the T-90's reach (600 m of its 900 against vehicles): air defence is charged for it
    expect(result.tally!.airDefense.exposedS).toBeGreaterThan(100);
    expect(result.rewards[KINDS.indexOf("airDefense")]).toBeLessThan(0);
  });

  it("pays less for rounds fired close in, but firing while exposed still beats standing there idle", async () => {
    const close = (intent: UnitIntent) =>
      battle(
        (game) => {
          game.spawn("red", 1, T90, [1000, 300]);
          howitzer(game, [1000, 800]);
        },
        { artillery: intent },
      );
    const firing = await close("engage");
    const idle = await close("hold");
    // 500 m: a third of a round's pay, and in the T-90's reach the whole battle
    expect(firing.tally.aimed).toBeGreaterThanOrEqual(20);
    expect(firing.tally.exposedS).toBeGreaterThan(100);
    expect(idle.tally.exposedS).toBe(firing.tally.exposedS);
    expect(idle.artillery).toBeCloseTo(-0.25 * idle.tally.exposedS, 6);
    expect(firing.artillery).toBeCloseTo(2.5 * (200 / 600) * firing.tally.aimed - 0.25 * firing.tally.exposedS, 6);
    expect(firing.artillery).toBeGreaterThan(idle.artillery);
  });

  it("hide in a corner forever: nothing positive", async () => {
    const { artillery, tally } = await battle(
      (game) => {
        game.spawn("red", 1, T90, [1000, 300]);
        howitzer(game, [1900, 1300]);
      },
      { artillery: "back" },
    );
    expect(tally).toEqual({ fired: 0, aimed: 0, exposedS: 0, lost: 0 });
    // it drove away from its spot (following orders charges that) and earned nothing else
    expect(artillery).toBeLessThan(0);
  });

  it("fire at nothing: rounds spent without a target in reach on our order pay nothing, nor does an empty gun told to attack", async () => {
    const wasted = await battle(
      (game) => {
        game.spawn("red", 1, T90, [1000, 300]);
        howitzer(game, [1000, 1400], 24, true);
      },
      { artillery: "hold" },
    );
    expect(wasted.tally).toMatchObject({ fired: 24, aimed: 0, exposedS: 0 });
    expect(wasted.artillery).toBeLessThanOrEqual(0);

    // empty, on an attack order, a T-90 700 m off in its reach: `steady` paid it every second (+); now nothing, and exposed
    const empty = (rewards: RewardWeights) =>
      battle(
        (game) => {
          game.spawn("red", 1, T90, [1000, 300]);
          howitzer(game, [1000, 1000], 0);
        },
        { artillery: "engage" },
        rewards,
      );
    const before = await empty(BEFORE);
    const now = await empty(DEFAULT_REWARDS);
    expect(before.tally.fired).toBe(0);
    expect(before.artillery).toBeGreaterThan(50);
    expect(now.artillery).toBeCloseTo(-0.25 * now.tally.exposedS, 6);
    expect(now.artillery).toBeLessThan(0);
  });

  it("stand still out of range: nothing positive, out of the enemy's reach or in it", async () => {
    const still = (at: [number, number]) =>
      battle(
        (game) => {
          game.spawn("red", 1, T90, [300, 300]);
          // spotted 600 m off: identified, beyond the howitzer's 1,300 m (1,600 m) or within the T-90's 900 m (800 m)
          game.spawn("blue", 0, SPOTTER, [900, 300]);
          howitzer(game, at);
        },
        { artillery: "hold" },
      );
    const far = await still([1900, 300]);
    expect(far.tally).toEqual({ fired: 0, aimed: 0, exposedS: 0, lost: 0 });
    expect(far.artillery).toBe(0);
    const near = await still([1100, 300]);
    expect(near.tally.exposedS).toBeGreaterThan(100);
    expect(near.artillery).toBeCloseTo(-0.25 * near.tally.exposedS, 6);
  });

  it("charges nothing for what flies, nor for a ground unit whose weapons reach only aircraft", async () => {
    const context = fakeContext(0, true);
    // a Mi-28's missiles reach a vehicle 650 m off (it's 500 m away); a Pantsir's only what flies (566 m away)
    expect(context.units["eastern_mi_28_havoc_mi_28nm"]!.groundReachM).toEqual({ infantry: 0, vehicle: 650 });
    const { tally, artillery } = await battle(
      (game) => {
        game.spawn("red", 1, "eastern_mi_28_havoc_mi_28nm", [1000, 900]);
        game.spawn("red", 1, "eastern_pantsir_pantsir_sm", [1400, 1000]);
        howitzer(game, [1000, 1400]);
      },
      { artillery: "hold" },
    );
    expect(tally.exposedS).toBe(0);
    expect(artillery).toBe(0);
  });
});
