import { describe, expect, it } from "vitest";
import { digitsOf, easeOut, planRoll, wheelAt } from "./odometer";

describe("the odometer's wheels", () => {
  it("reads a number's digits ones first", () => {
    expect(digitsOf(1_234_567)).toEqual([7, 6, 5, 4, 3, 2, 1]);
    expect(digitsOf(0)).toEqual([0]);
  });

  it("counts up from zero with the low wheels spinning more, every wheel ending on its digit", () => {
    const rolls = planRoll([], 1_234_567, 1_234_567);
    expect(rolls.map((roll) => roll.from)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    // the change's highest place is the millions: the wheels below spin up to three whole turns, the top one only to 1
    expect(rolls.map((roll) => roll.distance)).toEqual([37, 36, 35, 34, 23, 12, 1]);
    expect(rolls.map((roll) => wheelAt(roll, 1))).toEqual([7, 6, 5, 4, 3, 2, 1]);
  });

  it("rolls only forward, through 9 into 0, and turns only the wheels a small change reaches", () => {
    const rolls = planRoll(digitsOf(1_299), 1_302, 3);
    expect(rolls.map((roll) => roll.distance)).toEqual([3, 1, 1, 0]);
    expect(rolls.map((roll) => wheelAt(roll, 1))).toEqual([2, 0, 3, 1]);
  });

  it("starts a wheel the number grows into at 0", () => {
    const rolls = planRoll(digitsOf(99_999), 100_000, 1);
    expect(rolls).toHaveLength(6);
    expect(rolls[5]).toEqual({ from: 0, distance: 1 });
    expect(rolls.slice(0, 5).every((roll) => roll.distance === 1)).toBe(true);
  });

  it("takes a new total mid-roll from where the wheels are, still forward", () => {
    const [ones] = planRoll([8.5], 2, 4);
    expect(ones!.from).toBe(8.5);
    expect(ones!.distance).toBeCloseTo(3.5);
    expect(wheelAt(ones!, 1)).toBe(2);
    expect(wheelAt(ones!, 0.5)).toBeCloseTo(0.25);
  });

  it("eases out within 0 and 1", () => {
    expect(easeOut(0)).toBe(0);
    expect(easeOut(1)).toBe(1);
    expect(easeOut(2)).toBe(1);
    expect(easeOut(0.5)).toBeGreaterThan(0.5);
  });
});
