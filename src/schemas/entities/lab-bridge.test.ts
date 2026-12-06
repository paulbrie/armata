import { describe, expect, it } from "vitest";
import { BridgeCommandSchema, HoldRuleSchema } from "@/schemas/entities/lab-bridge";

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
