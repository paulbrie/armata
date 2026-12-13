import { describe, expect, it } from "vitest";
import type { BattleKill, FrameUnit } from "./frames";
import { BattleTallier, tallyBattle } from "./unit-tally";

const unit = (side: string, id: number, health: number, targets: FrameUnit["targets"] = []): FrameUnit => ({ side, id, kind: side === "blue" ? "abrams" : "t90", x: 0, y: 0, health, targets });
const at = (side: string, id: number) => [{ kind: "unit" as const, side, id, x: 0, y: 0 }];

describe("each unit's kills and damage, and the units lost (#945)", () => {
  it("shares a unit's life lost among the enemies aiming at it; a destroyed unit's last life goes to its killer", () => {
    const frames = [
      { timeS: 0, units: [unit("blue", 1, 100, at("red", 9)), unit("blue", 2, 100, at("red", 9)), unit("red", 9, 100)] },
      // red 9 loses 40, both blue aim at it: 20 each
      { timeS: 1, units: [unit("blue", 1, 100, at("red", 9)), unit("blue", 2, 100, at("red", 9)), unit("red", 9, 60)] },
      // then it's gone: its last 60 to its killer, blue 1
      { timeS: 2, units: [unit("blue", 1, 100), unit("blue", 2, 100)] },
    ];
    const kills: BattleKill[] = [{ tick: 20, timeS: 2, victim: { side: "red", id: 9, kind: "t90" }, killer: { side: "blue", id: 1, kind: "abrams" } }];
    const tally = tallyBattle(frames, kills);
    expect(tally.units.get("blue:1")).toMatchObject({ kills: 1, damage: 80 });
    expect(tally.units.get("blue:2")).toMatchObject({ kills: 0, damage: 20 });
    expect(tally.lost).toEqual([{ side: "red", id: 9, kind: "t90", kills: 0, damage: 0, goneS: 1, killer: { side: "blue", id: 1, kind: "abrams" }, how: "destroyed" }]);
  });

  it("credits nobody for life lost with no one aiming, and a unit back on the field (a squad off its carrier) isn't lost", () => {
    const frames = [
      { timeS: 0, units: [unit("blue", 1, 100), unit("red", 9, 100)] },
      { timeS: 1, units: [unit("blue", 1, 70)] },
      { timeS: 2, units: [unit("blue", 1, 70), unit("red", 9, 100)] },
    ];
    const tally = tallyBattle(frames, []);
    expect(tally.units.get("red:9")!.damage).toBe(0);
    expect(tally.lost).toEqual([]);
    // gone for good without a kill: withdrawn
    expect(tallyBattle(frames.slice(0, 2), []).lost).toMatchObject([{ side: "red", id: 9, how: "gone", killer: null }]);
  });
});

describe("a battle tallied frame by frame (#945)", () => {
  it("credits a squad's killer once, at its last disappearance, not when it boarded its carrier", () => {
    const frames = [
      { timeS: 0, units: [unit("red", 9, 100), unit("blue", 1, 100)] },
      // boards a carrier: gone a while, nobody hurt it
      { timeS: 1, units: [unit("blue", 1, 100)] },
      { timeS: 2, units: [unit("red", 9, 100), unit("blue", 1, 100, at("red", 9))] },
      { timeS: 3, units: [unit("blue", 1, 100)] },
    ];
    const kills: BattleKill[] = [{ tick: 30, timeS: 3, victim: { side: "red", id: 9, kind: "t90" }, killer: { side: "blue", id: 1, kind: "abrams" } }];
    expect(tallyBattle(frames, kills).units.get("blue:1")).toMatchObject({ kills: 1, damage: 100 });
    // asked again: the same (a tally doesn't change what the frames counted)
    const tallier = new BattleTallier();
    for (const frame of frames) tallier.add(frame);
    tallier.tally(kills);
    expect(tallier.tally(kills).units.get("blue:1")).toMatchObject({ kills: 1, damage: 100 });
  });

  it("counts a kill stamped a moment after the frame shown only once its victim is gone", () => {
    const tallier = new BattleTallier();
    tallier.add({ timeS: 0, units: [unit("blue", 1, 100, at("red", 9)), unit("red", 9, 100)] });
    const kills: BattleKill[] = [{ tick: 5, timeS: 0.5, victim: { side: "red", id: 9, kind: "t90" }, killer: { side: "blue", id: 1, kind: "abrams" } }];
    expect(tallier.tally(kills).units.get("blue:1")!.kills).toBe(0);
    tallier.add({ timeS: 1, units: [unit("blue", 1, 100)] });
    expect(tallier.tally(kills).units.get("blue:1")).toMatchObject({ kills: 1, damage: 100 });
  });

  it("is the same added a frame at a time as all at once", () => {
    const frames = [
      { timeS: 0, units: [unit("blue", 1, 100, at("red", 9)), unit("red", 9, 100)] },
      { timeS: 1, units: [unit("blue", 1, 100, at("red", 9)), unit("red", 9, 50)] },
    ];
    const tallier = new BattleTallier();
    tallier.add(frames[0]!);
    expect(tallier.tally([]).units.get("blue:1")!.damage).toBe(0);
    tallier.add(frames[1]!);
    expect(tallier.tally([])).toEqual(tallyBattle(frames, []));
    expect(tallier.count).toBe(2);
  });
});
