import { describe, expect, it } from "vitest";
import { rawSampleViews, sampleContext } from "@/lib/armata/fixtures";
import { PlainViewSchema } from "@/schemas/armata/view";
import { frameOf, sceneOf, thin } from "@/lib/armata/sim/frames";

const scenario = JSON.stringify({
  map: {
    size: [2000, 1500],
    surfaces: [
      { kind: "road", shape: { kind: "stroke", points: [[0, 10], [100, 10]], width_m: 12 } },
      { kind: "dirt_track", shape: { kind: "stroke", points: [[5, 5], [6, 6]] } },
      { kind: "paving", shape: { kind: "polygon", ring: [[0, 0], [1, 1], [2, 0]] } },
      { kind: "road", shape: { kind: "stroke", points: [[1, 1]] } },
    ],
    forests: [{ shape: { kind: "polygon", ring: [[0, 0], [1, 0], [50, 0], [50, 50], [0, 50]] } }],
    buildings: [{ geometry: { frame: { translation: [300.04, 400.06, 0] } } }, { geometry: {} }],
  },
  skirmish: { sites: { entries: [{ side: "blue", center: [1000, 1490] }, { side: "red", center: [1000, 10] }] } },
});

describe("sceneOf", () => {
  it("keeps the roads' centre lines, thinned forests, building centres, the objectives and entries", () => {
    const scene = sceneOf(scenario, sampleContext());
    expect(scene.size).toEqual([2000, 1500]);
    expect(scene.roads).toEqual([
      { points: [[0, 10], [100, 10]], width: 12 },
      { points: [[5, 5], [6, 6]], width: 6 },
    ]);
    // [1, 0] is within 12 m of [0, 0]: dropped
    expect(scene.forests).toEqual([[[0, 0], [50, 0], [50, 50], [0, 50]]]);
    expect(scene.buildings).toEqual([[300, 400.1]]);
    expect(scene.entries.map((entry) => entry.side)).toEqual(["blue", "red"]);
    expect(scene.objectives.map((objective) => objective.id)).toEqual(["crossroads", "bridge", "hill"]);
    expect(scene.sides).toEqual(["blue", "red"]);
    expect(scene.kinds.rifle_squad).toEqual({ name: "Rifle Squad", category: "inf" });
  });

  it("falls back on the briefing's map size", () => {
    expect(sceneOf("{}", sampleContext()).size).toEqual([2000, 1500]);
  });
});

describe("frameOf", () => {
  it("puts each side's own units on the frame, with the first view's holders and scores", () => {
    const context = sampleContext();
    const blue = PlainViewSchema.parse(rawSampleViews[1]);
    const red = PlainViewSchema.parse({ tick: blue.tick, own: [{ ...blue.own[1], id: 900, position: [10, 20, 0] }] });
    blue.skirmish!.objectives[0]!.owner = "red";
    blue.skirmish!.scores = [12.4, 30.6];
    const frame = frameOf(context, [
      { side: "blue", view: blue },
      { side: "red", view: red },
    ]);
    expect(frame.tick).toBe(114);
    expect(frame.timeS).toBe(11.4);
    expect(frame.units.filter((unit) => unit.side === "blue")).toHaveLength(blue.own.length);
    // a squad's health is its soldiers' average: (100 + 20 + 100 + 65 + 100 + 100 + 100 + 30) / 8
    expect(frame.units[0]).toEqual({ id: 0, side: "blue", kind: "rifle_squad", x: 962.7, y: 1271.4, health: 77 });
    expect(frame.units.at(-1)).toMatchObject({ id: 900, side: "red", x: 10, y: 20 });
    expect(frame.holders).toEqual({ crossroads: "red", bridge: null, hill: null });
    expect(frame.scores).toEqual({ blue: 12, red: 31 });
  });
});

describe("thin", () => {
  it("keeps the first and last points and those far enough apart", () => {
    expect(thin([[0, 0], [1, 0], [2, 0], [30, 0], [31, 0]], 10)).toEqual([[0, 0], [30, 0], [31, 0]]);
  });
});
