import { describe, expect, it } from "vitest";
import { armyOf, mapOfJob, sizeOf } from "./protocol";

describe("a map's size (#945: mixed sizes)", () => {
  it("is the settings' one, or with mixed each seed's own: all three sizes, apart from the army", () => {
    expect(sizeOf({ mapSize: "medium" }, 7)).toBe("medium");
    const seeds = Array.from({ length: 300 }, (_, i) => 101 + i);
    const sizes = seeds.map((seed) => sizeOf({ mapSize: "mixed" }, seed));
    for (const size of ["small", "medium", "large"] as const) expect(sizes.filter((each) => each === size).length).toBeGreaterThan(70);
    expect(sizeOf({ mapSize: "mixed" }, 123)).toBe(sizeOf({ mapSize: "mixed" }, 123));
    // not the army's pattern: each army sees each size
    const armies = { armies: ["us", "europe", "eastern"] as ("us" | "europe" | "eastern")[] };
    const pairs = new Set(seeds.map((seed) => `${armyOf(armies, seed)}:${sizeOf({ mapSize: "mixed" }, seed)}`));
    expect(pairs.size).toBe(9);
    expect(mapOfJob({ difficulty: "hard", mapSize: "mixed", armies: ["us"] }, { mapSeed: 123 }).size).toBe(sizeOf({ mapSize: "mixed" }, 123));
  });
});
