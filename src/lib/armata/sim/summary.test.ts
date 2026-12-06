import { describe, expect, it } from "vitest";
import type { BattleFrame, BattleKill, BattleScene } from "@/lib/armata/sim/frames";
import type { EpisodeResult } from "@/lib/armata/sim/episode";
import { summarizeBattle } from "@/lib/armata/sim/summary";

const scene: BattleScene = {
  size: [2000, 1500],
  roads: [],
  forests: [],
  buildings: [],
  objectives: [
    { id: "hill", center: [0, 0], radius: 50, kind: null },
    { id: "bridge", center: [100, 0], radius: 50, kind: null },
  ],
  entries: [],
  sides: ["blue", "red"],
  kinds: { rifle: { name: "Rifle Squad", category: "inf" }, hmmwv: { name: "HMMWV", category: "veh" } },
};

const unit = (side: string, id: number, kind: string) => ({ id, side, kind, x: 0, y: 0, health: 100 });
const frame = (timeS: number, units: BattleFrame["units"], holders: BattleFrame["holders"], scores: BattleFrame["scores"]): BattleFrame => ({
  tick: timeS * 30,
  timeS,
  phase: "battle",
  units,
  holders,
  scores,
  result: null,
});

describe("summarizeBattle", () => {
  it("counts each side's units once, its losses and their killers, and samples the score over time", () => {
    const frames = [
      frame(0, [unit("blue", 1, "rifle"), unit("red", 1, "hmmwv")], { hill: null, bridge: null }, { blue: 0, red: 0 }),
      frame(30, [unit("blue", 1, "rifle"), unit("blue", 2, "hmmwv"), unit("red", 1, "hmmwv")], { hill: "red", bridge: null }, { blue: 0, red: 4.4 }),
      frame(60, [{ ...unit("blue", 2, "hmmwv"), ammo: 20, seen: true, targets: [{ kind: "unit" as const, side: "red", id: 1, x: 0, y: 0 }] }, { ...unit("red", 1, "hmmwv"), ammo: 26 }], { hill: "red", bridge: "blue" }, { blue: 3, red: 9 }),
      frame(75, [unit("red", 1, "hmmwv"), unit("red", 2, "rifle")], { hill: "red", bridge: "red" }, { blue: 5, red: 20 }),
    ];
    const kills: BattleKill[] = [
      { tick: 1500, timeS: 50, victim: { side: "blue", id: 1, kind: "rifle" }, killer: { side: "red", id: 1, kind: "hmmwv" } },
      { tick: 2100, timeS: 70, victim: { side: "blue", id: 2, kind: "hmmwv" }, killer: { side: "red", id: 1, kind: "hmmwv" } },
      { tick: 2200, timeS: 73, victim: { side: "red", id: 3, kind: "rifle" }, killer: null },
    ];
    const result = { timeS: 75.4, result: "lost" } as EpisodeResult;
    const summary = summarizeBattle(scene, frames, kills, result, 60);

    expect(summary).toMatchObject({ result: "lost", timeS: 75, sides: ["blue", "red"], scores: { blue: 5, red: 20 } });
    expect(summary.fielded).toEqual({ blue: { "Rifle Squad": 1, HMMWV: 1 }, red: { HMMWV: 1, "Rifle Squad": 1 } });
    expect(summary.fieldedByCategory).toEqual({ blue: { inf: 1, veh: 1 }, red: { veh: 1, inf: 1 } });
    expect(summary.lost).toEqual({ blue: { "Rifle Squad": 1, HMMWV: 1 }, red: { "Rifle Squad": 1 } });
    expect(summary.kills).toEqual({ "red HMMWV → blue Rifle Squad": 1, "red HMMWV → blue HMMWV": 1, "nobody → red Rifle Squad": 1 });
    expect(summary.timeline).toEqual([
      { timeS: 0, scores: { blue: 0, red: 0 }, held: { blue: 0, red: 0 }, units: { blue: 1, red: 1 }, seen: { blue: 0, red: 0 }, lowAmmo: { blue: 0, red: 0 }, aiming: { blue: 0, red: 0 } },
      // blue's HMMWV: seen by red, at 20 % of its rounds (red's, at 26 %, isn't low yet), aiming at red's HMMWV
      {
        timeS: 60,
        scores: { blue: 3, red: 9 },
        held: { blue: 1, red: 1 },
        units: { blue: 1, red: 1 },
        seen: { blue: 1, red: 0 },
        lowAmmo: { blue: 1, red: 0 },
        aiming: { blue: 1, red: 0 },
      },
      {
        timeS: 75,
        scores: { blue: 5, red: 20 },
        held: { blue: 0, red: 2 },
        units: { blue: 0, red: 2 },
        seen: { blue: 0, red: 0 },
        lowAmmo: { blue: 0, red: 0 },
        aiming: { blue: 0, red: 0 },
      },
    ]);
    expect(summary.firstHeld).toEqual({ red: { objective: "hill", timeS: 30 }, blue: { objective: "bridge", timeS: 60 } });
  });

  it("says nothing much of a game with no frames", () => {
    expect(summarizeBattle(scene, [], [], null)).toMatchObject({ result: null, timeS: 0, scores: {}, timeline: [], fielded: { blue: {}, red: {} } });
  });
});
