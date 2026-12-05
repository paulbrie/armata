import { describe, expect, it } from "vitest";
import { MAX_GAME_S, MAX_GENERATIONS, TrainingConfigSchema, WHOLE_GAME_S, moreGenerationsFormSchema } from "@/schemas/entities/tnn";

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

  it("plays red at the level asked; a training from before #413 (no level) played the easy AI, and still does", () => {
    expect(TrainingConfigSchema.parse({}).difficulty).toBe("easy");
    expect(TrainingConfigSchema.parse({ difficulty: "hard" }).difficulty).toBe("hard");
    expect(TrainingConfigSchema.safeParse({ difficulty: "brutal" }).success).toBe(false);
  });
});

describe("moreGenerationsFormSchema", () => {
  it("takes as many more as the training has room for", () => {
    const schema = moreGenerationsFormSchema(990);
    expect(schema.parse({ generations: "10" }).generations).toBe(10);
    expect(schema.safeParse({ generations: 11 }).error?.issues[0]?.message).toBe("At most 10");
    expect(schema.safeParse({ generations: 0 }).success).toBe(false);
    expect(moreGenerationsFormSchema(0).parse({ generations: MAX_GENERATIONS }).generations).toBe(MAX_GENERATIONS);
  });
});
