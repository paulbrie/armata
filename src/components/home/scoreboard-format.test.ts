import { describe, expect, it } from "vitest";
import { decisionTime, share } from "@/components/home/scoreboard-format";
import { FIRST_TINY_NET, timeBattlegroupDecision, timeTinyNetDecision } from "@/components/home/scoreboard-timing";
import { shapeOf } from "@/lib/armata/tnn/commander";
import { weightCount } from "@/lib/armata/tnn/net";
import { paramCount } from "@/lib/lite/brain";
import { ARMATA_LAYOUT, armataSlotKinds } from "@/lib/lite/armata/trainer";

describe("the scoreboard's numbers (#868)", () => {
  it("writes a decision's time to a readable precision", () => {
    expect(decisionTime(2965.5)).toBe("3.0 s");
    expect(decisionTime(107.4)).toBe("107 ms");
    expect(decisionTime(0.4237)).toBe("0.42 ms");
    expect(decisionTime(0.01)).toBe("0.01 ms");
    // a tiny net's: millionths of a second (#927)
    expect(decisionTime(0.004237)).toBe("4.2 µs");
    expect(decisionTime(0.00042)).toBe("0.42 µs");
    expect(decisionTime(0.000001)).toBe("< 0.01 µs");
  });

  it("gives a share in whole percent", () => {
    expect(share(36, 40)).toBe(90);
    expect(share(0, 0)).toBe(0);
  });
});

describe("timeBattlegroupDecision (#868)", () => {
  it("runs one pass of each of a battlegroup's networks, timed on the clock given", () => {
    let clock = 0;
    // each reading of the clock moves it 20 ms: the first batch (200 passes) lasts long enough, as each after it
    const now = () => (clock += 20);
    const timed = timeBattlegroupDecision(16, now, () => 0.5);
    const kinds = armataSlotKinds();
    expect(timed.networks).toBe(kinds.length);
    expect(timed.weights).toBe(kinds.reduce((sum, kind) => sum + paramCount(16, ARMATA_LAYOUT.shapeOf(kind)), 0));
    expect(timed.ms).toBe(20 / 200);
    // on the real clock it is a small fraction of a millisecond
    expect(timeBattlegroupDecision(16).ms).toBeLessThan(1);
  });
});

describe("timeTinyNetDecision (#927)", () => {
  it("is the first commander's shape: version 6's inputs and outputs, 6 hidden, 365 weights", () => {
    expect(FIRST_TINY_NET).toEqual(shapeOf(6, 6));
    expect(weightCount(FIRST_TINY_NET)).toBe(365);
  });

  it("runs one pass of one tiny net, timed on the clock given", () => {
    let clock = 0;
    const now = () => (clock += 20);
    expect(timeTinyNetDecision(FIRST_TINY_NET, now, () => 0.5)).toEqual({ ms: 20 / 200, networks: 1, weights: 365 });
    // on the real clock, a few millionths of a second (well under a battlegroup's, which is nine networks wider)
    expect(timeTinyNetDecision().ms).toBeLessThan(0.1);
  });
});
