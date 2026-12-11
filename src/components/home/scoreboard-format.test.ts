import { describe, expect, it } from "vitest";
import { decisionTime, share } from "@/components/home/scoreboard-format";
import { timeBattlegroupDecision } from "@/components/home/scoreboard-timing";
import { paramCount } from "@/lib/lite/brain";
import { ARMATA_LAYOUT, armataSlotKinds } from "@/lib/lite/armata/trainer";

describe("the scoreboard's numbers (#868)", () => {
  it("writes a decision's time to a readable precision", () => {
    expect(decisionTime(2965.5)).toBe("3.0 s");
    expect(decisionTime(107.4)).toBe("107 ms");
    expect(decisionTime(0.004237)).toBe("0.0042 ms");
    expect(decisionTime(0.00001)).toBe("< 0.0001 ms");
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
