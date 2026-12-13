import { describe, expect, it } from "vitest";
import type { BattleKill, FrameUnit } from "@/lib/armata/sim/frames";
import { KILL_AIM_S, KillWatch } from "./watch";

const unit = (side: string, id: number, kind: string, aimAt?: { side: string; id: number }): FrameUnit => ({
  id,
  side,
  kind,
  x: 0,
  y: 0,
  health: 50,
  ...(aimAt ? { targets: [{ kind: "unit" as const, side: aimAt.side, id: aimAt.id, x: 0, y: 0 }] } : {}),
});

const seats = (resold: number[] = []) => ({ blue: { side: "blue", resoldIds: new Set(resold) }, red: null });
const look = (timeS: number, units: FrameUnit[], kills: BattleKill[] = [], resold: number[] = []) => ({
  tick: timeS * 10,
  timeS,
  frame: { tick: timeS * 10, timeS, phase: "active", units, holders: {}, scores: {}, result: null },
  kills,
  seats: seats(resold),
});

describe("KillWatch: the kills of a battle cut at its duration, from its frames (#945)", () => {
  it("puts a unit gone to the last enemy that aimed at it, at the moment it went", () => {
    const watch = new KillWatch();
    expect(watch.take(look(1, [unit("blue", 1, "tank", { side: "red", id: 7 }), unit("red", 7, "ifv")]))).toEqual([]);
    expect(watch.take(look(2, [unit("blue", 1, "tank")]))).toEqual([
      { tick: 20, timeS: 2, victim: { side: "red", id: 7, kind: "ifv" }, killer: { side: "blue", id: 1, kind: "tank" } },
    ]);
  });

  it("doesn't count a unit nothing aimed at lately, nor one its seat resold", () => {
    const watch = new KillWatch();
    watch.take(look(1, [unit("blue", 1, "tank", { side: "red", id: 7 }), unit("red", 7, "ifv"), unit("blue", 2, "jet"), unit("red", 8, "truck", { side: "blue", id: 3 }), unit("blue", 3, "ifv")]));
    // red 7 gone long after it was aimed at; blue 2 never aimed at; blue 3 resold by its seat
    expect(watch.take(look(2 + KILL_AIM_S, [unit("blue", 1, "tank")], [], [3]))).toEqual([]);
  });

  it("doesn't count a unit last seen withdrawing: a jet out of fuel, a unit sent home for a refund", () => {
    const watch = new KillWatch();
    watch.take({ ...look(1, [unit("blue", 1, "sam", { side: "red", id: 9 }), unit("red", 9, "jet"), unit("red", 10, "tank"), unit("blue", 2, "ifv", { side: "red", id: 10 })]), views: { red: { own: [{ id: 9, withdrawing: true }, { id: 10 }] } } });
    // both gone at once while aimed at: the jet left, the tank was destroyed
    expect(watch.take(look(2, [unit("blue", 1, "sam"), unit("blue", 2, "ifv")])).map((kill) => kill.victim.id)).toEqual([10]);
  });

  it("keeps the report's kills, once each: those the frames listed aren't listed again", () => {
    const watch = new KillWatch();
    watch.take(look(1, [unit("blue", 1, "tank", { side: "red", id: 7 }), unit("red", 7, "ifv"), unit("red", 8, "squad")]));
    expect(watch.take(look(2, [unit("blue", 1, "tank"), unit("red", 8, "squad")]))).toHaveLength(1);
    const report: BattleKill[] = [
      { tick: 15, timeS: 1.5, victim: { side: "red", id: 7, kind: "ifv" }, killer: { side: "blue", id: 1, kind: "tank" } },
      { tick: 18, timeS: 1.8, victim: { side: "red", id: 8, kind: "squad" }, killer: { side: "blue", id: 1, kind: "tank" } },
    ];
    expect(watch.take(look(3, [unit("blue", 1, "tank")], report)).map((kill) => kill.victim.id)).toEqual([8]);
  });
});
