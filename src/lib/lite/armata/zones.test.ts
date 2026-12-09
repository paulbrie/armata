import { describe, expect, it } from "vitest";
import { ARMATA_COMMANDER_NET, kindOrdersOf, splitZones, ZONES } from "./commander-net";

describe("a kind split across the zones (#733)", () => {
  it("reads the commander's zone scores as shares, its highest-scored zone kept as the kind's", () => {
    const out = new Float32Array(ARMATA_COMMANDER_NET.outputs);
    // the first kind: left 0, middle 0.4, right 0.2
    out[1] = 0.4;
    out[2] = 0.2;
    const [first] = kindOrdersOf(out, 3);
    expect(first!.zone).toBe(1);
    expect(first!.shares!.reduce((sum, share) => sum + share, 0)).toBeCloseTo(1, 6);
    expect(first!.shares![1]).toBeGreaterThan(first!.shares![2]!);
    expect(first!.shares![2]).toBeGreaterThan(first!.shares![0]!);
    // a map of two zones: two shares
    expect(kindOrdersOf(out, 2)[0]!.shares).toHaveLength(2);
    expect(ZONES).toBe(3);
  });

  it("gives each zone its count (largest remainder), all units placed", () => {
    const split = splitZones([5, 1, 3, 9], [0.5, 0.25, 0.25], new Map());
    const counts = [0, 1, 2].map((zone) => [...split.values()].filter((each) => each === zone).length);
    expect(counts).toEqual([2, 1, 1]);
    expect([...split.keys()].sort((a, b) => a - b)).toEqual([1, 3, 5, 9]);
    // one unit: to the highest share
    expect(splitZones([7], [0.2, 0.3, 0.5], new Map()).get(7)).toBe(2);
  });

  it("keeps each unit in its zone while that zone still wants units (no swapping about)", () => {
    const had = new Map([
      [1, 2],
      [2, 2],
      [3, 0],
      [4, 1],
    ]);
    // the same shares: nobody moves
    expect(splitZones([1, 2, 3, 4], [0.25, 0.25, 0.5], had)).toEqual(had);
    // the right zone wants one fewer, the left one more: only one of the right's moves, to the left
    const next = splitZones([1, 2, 3, 4], [0.5, 0.25, 0.25], had);
    expect(next.get(3)).toBe(0);
    expect(next.get(4)).toBe(1);
    expect([next.get(1), next.get(2)].sort()).toEqual([0, 2]);
  });

  it("places a unit new since the last word where its kind is short", () => {
    const had = new Map([
      [1, 0],
      [2, 0],
    ]);
    expect(splitZones([1, 2, 3], [0.67, 0, 0.33], had).get(3)).toBe(2);
  });
});
