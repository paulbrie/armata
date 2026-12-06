import { describe, expect, it } from "vitest";
import { BridgeCommandSchema, HoldRuleSchema, PlayOptionsSchema } from "@/schemas/entities/lab-bridge";

const N = "7d1f8a3e-2b4c-4d5e-8f60-123456789abc";

describe("the hold rule's schema", () => {
  it("takes a ratio, a lead or both, on a test or a watch", () => {
    expect(HoldRuleSchema.parse({ ratio: 1.5 })).toEqual({ ratio: 1.5 });
    expect(HoldRuleSchema.parse({ ratio: 2, lead: 150 })).toEqual({ ratio: 2, lead: 150 });
    expect(HoldRuleSchema.safeParse({}).success).toBe(false);
    expect(HoldRuleSchema.safeParse({ lead: 10.5 }).success).toBe(false);
    expect(HoldRuleSchema.safeParse({ ratio: 0 }).success).toBe(false);
    expect(BridgeCommandSchema.parse({ type: "exam", networkId: N, maps: ["101"], hold: { lead: 100 } })).toMatchObject({ hold: { lead: 100 } });
    expect(BridgeCommandSchema.parse({ type: "watch", networkId: N, map: "121", hold: { ratio: 1.5 } })).toMatchObject({ hold: { ratio: 1.5 } });
  });
});

describe("the placing what-ifs' schema", () => {
  it("takes spread, a guard or both, on a test or a watch", () => {
    expect(PlayOptionsSchema.parse({ spread: true })).toEqual({ spread: true });
    expect(PlayOptionsSchema.parse({ guard: 0 })).toEqual({ guard: 0 });
    expect(PlayOptionsSchema.safeParse({}).success).toBe(false);
    expect(PlayOptionsSchema.safeParse({ guard: 1.5 }).success).toBe(false);
    expect(PlayOptionsSchema.safeParse({ guard: 11 }).success).toBe(false);
    expect(BridgeCommandSchema.parse({ type: "exam", networkId: N, maps: ["101"], play: { guard: 1 } })).toMatchObject({ play: { guard: 1 } });
    expect(BridgeCommandSchema.parse({ type: "watch", networkId: N, map: "121", play: { spread: true } })).toMatchObject({ play: { spread: true } });
  });
});

describe("the seed command", () => {
  it("names a version, a hidden layer and output biases", () => {
    const seed = { type: "seed", name: "Rush", version: 5, hidden: 6, biases: { attack: 1, "want.tank": 1.1 } };
    expect(BridgeCommandSchema.parse(seed)).toMatchObject(seed);
    expect(BridgeCommandSchema.safeParse({ ...seed, hidden: 99 }).success).toBe(false);
  });
});
