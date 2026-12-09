import { describe, expect, it } from "vitest";
import { coverOf, inTreeLine, nearestBuilding, nearestTreeLine, TREE_LINE_M } from "./cover";

/** A scenario's map as the command line writes it: two houses and a square wood. */
const scenario = JSON.stringify({
  map: {
    buildings: [{ geometry: { frame: { translation: [100, 100, 0] } } }, { geometry: { frame: { translation: [400, 120, 0] } } }],
    forests: [
      {
        shape: {
          kind: "polygon",
          ring: [
            [200, 200],
            [300, 200],
            [300, 300],
            [200, 300],
          ],
        },
      },
    ],
  },
});

describe("cover on Armata's map (#733)", () => {
  const cover = coverOf(scenario);

  it("reads the houses by their id (their index in the map) and the forests' outlines", () => {
    expect(cover.buildings).toEqual([
      [100, 100],
      [400, 120],
    ]);
    expect(cover.forests[0]!.box).toEqual([200, 200, 300, 300]);
  });

  it("counts a point inside a wood or near its edge as in its tree line", () => {
    expect(inTreeLine(cover, 250, 250)).toBe(true);
    expect(inTreeLine(cover, 200 - TREE_LINE_M + 1, 250)).toBe(true);
    expect(inTreeLine(cover, 200 - TREE_LINE_M - 5, 250)).toBe(false);
  });

  it("finds the nearest house and the nearest tree line within reach", () => {
    expect(nearestBuilding(cover, 120, 100, 300)).toMatchObject({ id: 0, metres: 20 });
    expect(nearestBuilding(cover, 120, 100, 10)).toBeNull();
    const trees = nearestTreeLine(cover, 150, 250, 300)!;
    expect(trees.point).toEqual([200, 250]);
    expect(trees.metres).toBeCloseTo(50);
    expect(nearestTreeLine(cover, 250, 250, 300)!.metres).toBe(0);
  });
});
