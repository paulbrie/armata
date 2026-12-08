import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, DEFAULT_REWARDS } from "@/lib/lite/defaults";
import { LITE_SAVE_VERSION, LiteConfigSchema, LiteSaveSchema, RewardWeightsSchema } from "@/schemas/entities/lite";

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
    expect(RewardWeightsSchema.parse(before)).toMatchObject({ seeOne: DEFAULT_REWARDS.seeOne, seeMany: DEFAULT_REWARDS.seeMany, steady: DEFAULT_REWARDS.steady });
  });

  it("keeps a save from before the armies' settings, but its battle length, rewards and networks", () => {
    for (const version of [1, 2]) {
      const old = {
        version,
        config: { ...DEFAULT_CONFIG, duration: 120, population: 40 },
        rewards: { approach: 1, hold: 0.5, capture: 20, damage: 7, death: -20, carry: 1, seeOne: 1, seeMany: -1, steady: 2 },
        generation: 40,
        slots: [{ kind: "tank", params: [1, 2, 3] }],
        history: [],
      };
      const save = LiteSaveSchema.parse(old);
      expect(save).toMatchObject({ version: LITE_SAVE_VERSION, generation: 0, slots: [], history: [] });
      expect(save.config).toEqual({ ...DEFAULT_CONFIG, population: 40 });
      expect(save.rewards).toEqual(DEFAULT_REWARDS);
    }
  });
});
