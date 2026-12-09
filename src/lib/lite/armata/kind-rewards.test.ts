import { describe, expect, it } from "vitest";
import { RewardWeightsSchema } from "@/schemas/entities/lite";
import { DEFAULT_REWARDS } from "../defaults";
import { appliesTo, weightsByKind, weightsFor, withOverride } from "./kind-rewards";

describe("a kind's own unit rewards", () => {
  it("pay its units over the shared weights, the other kinds as before", () => {
    const rewards = { ...DEFAULT_REWARDS, byKind: { tank: { death: -5, damage: 30 } } };
    expect(weightsFor(rewards, "tank")).toMatchObject({ death: -5, damage: 30, kill: DEFAULT_REWARDS.kill });
    expect(weightsFor(rewards, "infantry")).toMatchObject({ death: DEFAULT_REWARDS.death, damage: DEFAULT_REWARDS.damage });
    const all = weightsByKind(rewards);
    expect(all.tank.death).toBe(-5);
    expect(all.aircraft.death).toBe(DEFAULT_REWARDS.death);
  });

  it("are set and taken back: the shared weight (or null) removes one, a kind with none is dropped", () => {
    let byKind = withOverride(undefined, "artillery", "take", 0, 0.5);
    expect(byKind).toEqual({ artillery: { take: 0 } });
    byKind = withOverride(byKind, "artillery", "follow", 0.05, 0.02);
    expect(byKind).toEqual({ artillery: { take: 0, follow: 0.05 } });
    byKind = withOverride(byKind, "artillery", "take", 0.5, 0.5);
    expect(byKind).toEqual({ artillery: { follow: 0.05 } });
    expect(withOverride(byKind, "artillery", "follow", null, 0.02)).toEqual({});
  });

  it("only where a reward can pay the kind", () => {
    expect(appliesTo("resupply", "supply")).toBe(true);
    expect(appliesTo("resupply", "tank")).toBe(false);
    expect(appliesTo("steady", "artillery")).toBe(true);
    expect(appliesTo("take", "aircraft")).toBe(false);
    expect(appliesTo("cover", "helicopter")).toBe(false);
    expect(appliesTo("damage", "aircraft")).toBe(true);
  });

  it("travel in a save; a save from before has none", () => {
    expect(RewardWeightsSchema.parse({ ...DEFAULT_REWARDS, byKind: { tank: { death: -5 } } }).byKind).toEqual({ tank: { death: -5 } });
    expect(RewardWeightsSchema.parse({ damage: 10 }).byKind).toBeUndefined();
    expect(RewardWeightsSchema.safeParse({ ...DEFAULT_REWARDS, byKind: { tank: { win: 5 } } }).success).toBe(false);
  });
});
