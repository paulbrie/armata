import { describe, expect, it } from "vitest";
import { forward } from "./brain";
import { choiceAgreement, cloneErrors, cloneParamCount, fitClone, varianceWeights } from "./clone";

/** a small deterministic random (mulberry32) */
function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe("fitClone (#945)", () => {
  it("fits a script's rule: its outputs from its inputs, in forward's layout", () => {
    const random = seeded(7);
    const inputs: Float32Array[] = [];
    const targets: Float32Array[] = [];
    for (let s = 0; s < 600; s++) {
      const a = random() * 2 - 1, b = random() * 2 - 1;
      inputs.push(Float32Array.from([1, a, b]));
      // a rule as a script would write it: "engage" when a is high, "hold" against b, fully on or off
      targets.push(Float32Array.from([a > 0.2 ? 1 : -1, -b * 0.8]));
    }
    const fit = fitClone(inputs, targets, { hidden: 8, epochs: 300, batch: 32, rate: 0.01, random: seeded(1) });
    expect(fit.params.length).toBe(cloneParamCount(3, 2, 8));
    expect(fit.after).toBeLessThan(fit.before / 5);
    expect(fit.outputs[1]!.error).toBeLessThan(0.01);
    // what forward says is what was fitted
    const out = new Float32Array(2);
    forward(fit.params, 8, Float32Array.from([1, 0.9, 0.5]), new Float32Array(8), out);
    expect(out[0]).toBeGreaterThan(0.6);
    expect(out[1]).toBeCloseTo(-0.4, 1);
    expect(cloneErrors(fit.params, 8, inputs, targets).reduce((a, b) => a + b) / 2).toBeCloseTo(fit.after, 6);
  });

  it("refines a start of its size, and refuses one of another", () => {
    const inputs = [Float32Array.from([1, 0.5])];
    const targets = [Float32Array.from([0.3])];
    const first = fitClone(inputs, targets, { hidden: 4, epochs: 50, batch: 1, rate: 0.01, random: seeded(2) });
    const again = fitClone(inputs, targets, { hidden: 4, epochs: 50, batch: 1, rate: 0.01, random: seeded(3), start: first.params });
    expect(again.after).toBeLessThanOrEqual(first.after);
    expect(() => fitClone(inputs, targets, { hidden: 5, epochs: 1, batch: 1, rate: 0.01, random: seeded(4), start: first.params })).toThrow(/a start of/);
    expect(() => fitClone([], [], { hidden: 4, epochs: 1, batch: 1, rate: 0.01, random: seeded(5) })).toThrow(/no samples/);
  });

  it("fits a barely moving choice closely once weighted by how little it varies, and counts how often it picks as the script (#945)", () => {
    const random = seeded(11);
    const inputs: Float32Array[] = [];
    const targets: Float32Array[] = [];
    for (let s = 0; s < 800; s++) {
      const a = random() * 2 - 1;
      inputs.push(Float32Array.from([1, a, random() * 2 - 1]));
      // two buying scores a script keeps close (0.6 and 0.55), the second ahead when a > 0.3; a third output moving a lot
      targets.push(Float32Array.from([0.6, a > 0.3 ? 0.65 : 0.55, Math.sin(a * 3)]));
    }
    const weights = varianceWeights(targets);
    expect(weights[2]).toBe(1);
    expect(weights[1]!).toBeGreaterThan(1);
    const plain = fitClone(inputs, targets, { hidden: 8, epochs: 80, batch: 32, rate: 0.01, random: seeded(2) });
    const weighted = fitClone(inputs, targets, { hidden: 8, epochs: 80, batch: 32, rate: 0.01, random: seeded(2), outputWeights: weights });
    const agree = (params: Float32Array) => choiceAgreement(params, 8, inputs, targets, [0, 1]);
    expect(agree(weighted.params)).toBeGreaterThan(0.9);
    expect(agree(weighted.params)).toBeGreaterThanOrEqual(agree(plain.params));
    expect(choiceAgreement(weighted.params, 8, [], [], [0, 1])).toBe(1);
  });
});
