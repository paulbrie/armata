import { describe, expect, it } from "vitest";
import { ARTILLERY, aimFeatures, aimTarget, type AimEnemy, type AimWeights } from "./artillery";

const REACH = { rangeM: 1300, minRangeM: 150 };
const at = (x: number, y = 0): number[] => [x, y];
const enemy = (id: number, x: number, threat: AimEnemy["threat"] = "infantry", y = 0): AimEnemy => ({ id, at: at(x, y), threat });
const none = new Map<number, readonly number[]>();
const ZERO: AimWeights = [0, 0, 0, 0];

describe("a howitzer's target, as its network weighs them (#945)", () => {
  it("fires at nothing out of its reach, inside its least range, or flying", () => {
    const enemies = [enemy(1, 1400), enemy(2, 100), enemy(3, 600, "helicopter"), enemy(4, 600, "aircraft")];
    expect(aimTarget(at(0), REACH, enemies, none, [1, 1, 1, 1], null)).toBeNull();
    expect(aimTarget(at(0), REACH, [], none, ZERO, null)).toBeNull();
  });

  it("weighs near, group, soft and still as the network says; weights at 0: the nearest (as before #945)", () => {
    const tank = enemy(1, 400, "tank");
    const group = [enemy(2, 800), enemy(3, 800 + ARTILLERY.blastM - 1)];
    const enemies = [tank, ...group];
    expect(aimTarget(at(0), REACH, enemies, none, ZERO, null)).toBe(1);
    expect(aimTarget(at(0), REACH, enemies, none, [1, 0, 0, 0], null)).toBe(1);
    expect(aimTarget(at(0), REACH, enemies, none, [0, 1, 0, 0], null)).toBe(2);
    expect(aimTarget(at(0), REACH, enemies, none, [0, 0, 1, 0], null)).toBe(2);
    const before = new Map<number, readonly number[]>([
      [1, at(400)],
      [2, at(700)],
    ]);
    expect(aimTarget(at(0), REACH, enemies, before, [0, 0, 0, 1], null)).toBe(1);
    // the features themselves
    expect(aimFeatures(tank, at(0), REACH.rangeM, enemies, before)).toEqual([1 - 400 / 1300, 0, 0, 1]);
    expect(aimFeatures(group[0]!, at(0), REACH.rangeM, enemies, before)).toEqual([1 - 800 / 1300, 1 / ARTILLERY.groupOf, 1, 0]);
  });

  it("stays on its target unless another scores clearly more (each change costs an aim)", () => {
    const enemies = [enemy(1, 600), enemy(2, 500)];
    expect(aimTarget(at(0), REACH, enemies, none, [1, 0, 0, 0], 1)).toBe(1);
    expect(aimTarget(at(0), REACH, enemies, none, [3, 0, 0, 0], 1)).toBe(2);
    // its target gone out of reach: the best other
    expect(aimTarget(at(0), REACH, [enemy(1, 1400), enemy(2, 500)], none, ZERO, 1)).toBe(2);
  });
});
