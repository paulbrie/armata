import { describe, expect, it } from "vitest";
import { knobLabel, niceCeil, rewardScale, shareOf, significant, stepBy, valueAt } from "./knob";

describe("knob scales", () => {
  it("place a value on a linear arc and back, snapped to the step", () => {
    const scale = { min: 10, max: 1200, step: 10 };
    expect(shareOf(10, scale)).toBe(0);
    expect(shareOf(1200, scale)).toBe(1);
    expect(shareOf(5000, scale)).toBe(1);
    expect(valueAt(shareOf(900, scale), scale)).toBe(900);
    expect(valueAt(0.5004, scale)).toBe(610);
  });

  it("turn a log arc by multiples, to two significant digits", () => {
    const scale = { min: 0.001, max: 1, log: true };
    expect(shareOf(0.001, scale)).toBe(0);
    expect(shareOf(0.031622, scale)).toBeCloseTo(0.5, 3);
    expect(valueAt(0.5, scale)).toBe(0.032);
    expect(valueAt(shareOf(0.02, scale), scale)).toBe(0.02);
    expect(stepBy(0.02, scale, 1)).toBeGreaterThan(0.02);
    expect(stepBy(0.02, scale, -1)).toBeLessThan(0.02);
  });

  it("step by the keyboard within the range", () => {
    const scale = { min: 2, max: 200, step: 2 };
    expect(stepBy(36, scale, 1)).toBe(38);
    expect(stepBy(36, scale, -10)).toBe(16);
    expect(stepBy(198, scale, 5)).toBe(200);
  });

  it("span a reward around zero: four times its default, and its value now", () => {
    expect(rewardScale(10, 10)).toEqual({ min: -50, max: 50, step: 0.5 });
    expect(rewardScale(-20, -20)).toEqual({ min: -100, max: 100, step: 1 });
    expect(rewardScale(0.02, 0.02)).toEqual({ min: -0.1, max: 0.1, step: 0.001 });
    expect(rewardScale(10, 300).max).toBe(500);
  });

  it("read cleanly", () => {
    expect(niceCeil(0.08)).toBe(0.1);
    expect(niceCeil(40)).toBe(50);
    expect(niceCeil(2.2)).toBe(2.5);
    expect(significant(0.1 + 0.2)).toBe(0.3);
    expect(knobLabel(0.30000000000000004)).toBe("0.3");
    expect(knobLabel(1200)).toBe("1,200");
    expect(knobLabel(-20)).toBe("-20");
  });
});
