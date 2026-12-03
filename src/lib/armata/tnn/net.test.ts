import { describe, expect, it } from "vitest";
import { dice, forward, netLinks, randomWeights, weightCount } from "@/lib/armata/tnn/net";

describe("tiny network", () => {
  it("counts weights in carsim's layout", () => {
    expect(weightCount({ inputs: 3, hidden: 2, outputs: 2 })).toBe(3 * 2 + 2 + 2 * 2 + 2);
    expect(weightCount({ inputs: 3, hidden: 0, outputs: 2 })).toBe(3 * 2 + 2);
  });

  it("runs inputs → outputs without a hidden layer", () => {
    // o0 = 1·x0 + 2·x1 + 0.5, o1 = −x0 + 0·x1 − 1
    const w = [1, 2, -1, 0, 0.5, -1];
    expect(forward({ inputs: 2, hidden: 0, outputs: 2 }, w, [3, 4])).toEqual([11.5, -4]);
  });

  it("runs a tanh hidden layer, and hands its activations out", () => {
    // h0 = tanh(x0), h1 = tanh(−x1 + 1); out = 2·h0 + 3·h1 + 0.25
    const w = [1, 0, 0, -1, 0, 1, 2, 3, 0.25];
    const hidden: number[] = [];
    const [out] = forward({ inputs: 2, hidden: 2, outputs: 1 }, w, [0.5, 2], hidden);
    expect(hidden[0]).toBeCloseTo(Math.tanh(0.5));
    expect(hidden[1]).toBeCloseTo(Math.tanh(-1));
    expect(out).toBeCloseTo(2 * Math.tanh(0.5) + 3 * Math.tanh(-1) + 0.25);
  });

  it("refuses weights or inputs of the wrong size", () => {
    expect(() => forward({ inputs: 2, hidden: 0, outputs: 1 }, [1, 2], [1, 1])).toThrow(/3/);
    expect(() => forward({ inputs: 2, hidden: 0, outputs: 1 }, [1, 2, 3], [1])).toThrow(/2 inputs/);
  });

  it("rolls the same dice for the same seed, and carries on from a saved state", () => {
    const a = dice(42);
    const b = dice(42);
    const first = [a(), a(), a.gauss()];
    expect([b(), b(), b.gauss()]).toEqual(first);
    const resumed = dice(a.state());
    expect([resumed(), resumed()]).toEqual([a(), a()]);
    expect(first.every((value) => Number.isFinite(value))).toBe(true);
  });

  it("starts from small random weights, and lays them out as links", () => {
    const shape = { inputs: 3, hidden: 2, outputs: 2 };
    const w = randomWeights(shape, dice(1));
    expect(w).toHaveLength(weightCount(shape));
    expect(Math.max(...w.map(Math.abs))).toBeLessThan(1);
    const links = netLinks(shape, w)!;
    expect(links.ih).toHaveLength(2);
    expect(links.ih![0]).toEqual(w.slice(0, 3));
    expect(links.ho![1]).toEqual(w.slice(3 * 2 + 2 + 2, 3 * 2 + 2 + 4));
    expect(links.bias).toEqual(w.slice(-2));
    expect(netLinks(shape, [1])).toBeNull();
  });
});
