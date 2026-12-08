import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, DEFAULT_REWARDS } from "@/lib/lite/defaults";
import { LiteConfigSchema, RewardWeightsSchema } from "@/schemas/entities/lite";

describe("lite settings", () => {
  it("turns fog of war on for a save from before it", () => {
    const before: Record<string, unknown> = { ...DEFAULT_CONFIG };
    delete before.fog;
    expect(LiteConfigSchema.parse(before).fog).toBe(true);
    expect(LiteConfigSchema.parse({ ...DEFAULT_CONFIG, fog: false }).fog).toBe(false);
  });

  it("pays for seeing one enemy and charges for more by default, in a save from before them", () => {
    const before: Record<string, unknown> = { ...DEFAULT_REWARDS };
    delete before.seeOne;
    delete before.seeMany;
    delete before.steady;
    expect(RewardWeightsSchema.parse(before)).toMatchObject({ seeOne: 1, seeMany: -1, steady: 2 });
  });
});
