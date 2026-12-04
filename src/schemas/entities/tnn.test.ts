import { describe, expect, it } from "vitest";
import { MAX_GAME_S, TrainingConfigSchema, WHOLE_GAME_S } from "@/schemas/entities/tnn";

describe("TrainingConfigSchema", () => {
  it("plays whole battles by default (preparation + up to 30 minutes)", () => {
    expect(TrainingConfigSchema.parse({}).maxS).toBe(WHOLE_GAME_S);
    expect(WHOLE_GAME_S).toBeGreaterThan(30 * 60);
  });

  it("takes games up to an hour, and no shorter than 90 s", () => {
    expect(TrainingConfigSchema.parse({ maxS: MAX_GAME_S }).maxS).toBe(3600);
    expect(TrainingConfigSchema.safeParse({ maxS: MAX_GAME_S + 1 }).success).toBe(false);
    expect(TrainingConfigSchema.safeParse({ maxS: 89 }).success).toBe(false);
  });
});
