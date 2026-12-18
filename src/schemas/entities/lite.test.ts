import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, DEFAULT_REWARDS } from "@/lib/lite/defaults";
import { LITE_SAVE_VERSION, LiteConfigSchema, LiteSaveSchema, RewardWeightsSchema } from "@/schemas/entities/lite";

describe("lite settings", () => {
  it("keeps version 6 networks and their best, with links muted until selected", () => {
    const slots = [{ kind: "reserve", params: [1, 2, 3] }];
    const best = { key: "original", generation: 12, wins: 3, maps: 4, slots };
    const old = { version: 6, config: { ...DEFAULT_CONFIG, links: undefined, filterRequests: undefined }, rewards: DEFAULT_REWARDS, generation: 14, slots, best, history: [] };
    expect(LiteSaveSchema.parse(old)).toMatchObject({ version: LITE_SAVE_VERSION, slots, best, generation: 14, config: { links: "off", filterRequests: true } });
  });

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

  it("keeps the settings and rewards of a save of lite's own simulator (3) or of Armata's five kinds (4), not their networks (#733)", () => {
    for (const version of [3, 4]) {
      const old = { version, config: { ...DEFAULT_CONFIG, population: 40 }, rewards: { ...DEFAULT_REWARDS, kill: 33 }, generation: 64, slots: [{ kind: "reserve", params: [1, 2, 3] }], history: [] };
      const save = LiteSaveSchema.parse(old);
      expect(save).toMatchObject({ version: LITE_SAVE_VERSION, generation: 0, slots: [], history: [] });
      expect(save.config.population).toBe(40);
      expect(save.rewards.kill).toBe(33);
    }
  });

  it("keeps a save from before aircraft (5) but its commander, whose inputs and outputs grew by a kind (#733)", () => {
    const old = {
      version: 5,
      config: { ...DEFAULT_CONFIG, population: 36 },
      rewards: DEFAULT_REWARDS,
      generation: 313,
      slots: [
        { kind: "reserve", params: [1, 2, 3] },
        { kind: "commander", params: [4, 5, 6] },
      ],
      history: [],
    };
    expect(LiteSaveSchema.parse(old)).toMatchObject({ version: LITE_SAVE_VERSION, generation: 313, slots: [{ kind: "reserve", params: [1, 2, 3] }] });
    expect(LiteSaveSchema.parse(old).slots).toHaveLength(1);
  });
});
