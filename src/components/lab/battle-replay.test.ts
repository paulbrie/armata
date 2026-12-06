import { describe, expect, it } from "vitest";
import { frameIndexAt, lifeClass, sightOf, stepIndex, targetLabel, trailsOf, unitTitle } from "@/components/lab/battle-replay";
import type { BattleFrame } from "@/lib/armata/sim/frames";

const frame = (timeS: number, units: [string, number, number][]): BattleFrame => ({
  tick: timeS * 30,
  timeS,
  phase: "active",
  units: units.map(([side, id, x]) => ({ id, side, kind: "rifle_squad", x, y: 0, health: 100 })),
  holders: {},
  scores: {},
  result: null,
});

describe("the battle movie's clock", () => {
  it("finds the last frame at or before a time", () => {
    const frames = [frame(0, []), frame(1, []), frame(2, []), frame(2.5, []), frame(4, [])];
    expect(frameIndexAt(frames, 0)).toBe(0);
    expect(frameIndexAt(frames, 1.9)).toBe(1);
    expect(frameIndexAt(frames, 2.5)).toBe(3);
    expect(frameIndexAt(frames, 99)).toBe(4);
    expect(frameIndexAt([], 3)).toBe(-1);
  });

  it("draws each unit's path over the frames asked, a side's ids apart from the other's", () => {
    const frames = [
      frame(0, [["blue", 1, 0]]),
      frame(1, [["blue", 1, 5], ["red", 1, 50]]),
      frame(2, [["blue", 1, 9], ["red", 1, 40]]),
    ];
    const trails = trailsOf(frames, 1, 2);
    expect(trails.get("blue:1")).toEqual([[5, 0], [9, 0]]);
    expect(trails.get("red:1")).toEqual([[50, 0], [40, 0]]);
  });
});

describe("each unit's view range and life (#418)", () => {
  const scene = {
    kinds: {
      scouts: { name: "Army Scouts", category: "rec", sightM: 750 },
      jet: { name: "F-16C", category: "air", sightM: 1 },
      old: { name: "Kept before #418", category: "veh" },
    },
  };
  it("draws a circle at the kind's ground sight, none for aircraft or a kind that doesn't say", () => {
    expect(sightOf(scene, { kind: "scouts" })).toBe(750);
    expect(sightOf(scene, { kind: "jet" })).toBeNull();
    expect(sightOf(scene, { kind: "old" })).toBeNull();
    expect(sightOf(scene, { kind: "unknown" })).toBeNull();
  });

  it("colours life green, amber below 60 %, red below 30 %", () => {
    expect(lifeClass(100)).toContain("#3a9a4a");
    expect(lifeClass(59)).toContain("#d9a21b");
    expect(lifeClass(29)).toContain("#d64545");
  });
});

describe("unitTitle (a unit's tooltip, #425)", () => {
  const unit = { id: 7, side: "red", kind: "t72", x: 0, y: 0, health: 80 };
  it("says the ammunition left and who sees it, when the frame does", () => {
    expect(unitTitle({ ...unit, ammo: 35, seen: true }, "T-72", 350, "blue")).toBe("Red · T-72 #7 · 80% life · 35% ammunition · sees 350 m · seen by Blue");
  });
  it("leaves out what the frame doesn't say", () => {
    expect(unitTitle(unit, "T-72", null, "blue")).toBe("Red · T-72 #7 · 80% life");
  });
});

describe("step by step, and who aims at whom (#425)", () => {
  it("steps a frame at a time, within the movie", () => {
    expect(stepIndex(10, 4, 1)).toBe(5);
    expect(stepIndex(10, 4, -1)).toBe(3);
    expect(stepIndex(10, 0, -1)).toBe(0);
    expect(stepIndex(10, 9, 1)).toBe(9);
    // before the first frame: the first
    expect(stepIndex(10, -1, 1)).toBe(0);
  });

  it("names a target: the unit, a contact, the ground", () => {
    const frame = { units: [{ id: 11, side: "red", kind: "ztq_15", x: 0, y: 0, health: 100 }] };
    const name = (kind: string) => (kind === "ztq_15" ? "ZTQ-15" : kind);
    expect(targetLabel({ kind: "unit", side: "red", id: 11, x: 0, y: 0 }, frame, name)).toBe("Red ZTQ-15 #11");
    expect(targetLabel({ kind: "unit", side: "red", id: 12, x: 0, y: 0 }, frame, name)).toBe("Red unit #12");
    expect(targetLabel({ kind: "contact", x: 0, y: 0 }, frame, name)).toBe("an unidentified contact");
    expect(targetLabel({ kind: "ground", x: 0, y: 0 }, frame, name)).toBe("a point on the ground");
    const unit = { id: 0, side: "blue", kind: "abrams", x: 0, y: 0, health: 90 };
    expect(unitTitle(unit, "M1E3 Abrams", null, "red", ["Red ZTQ-15 #11"])).toBe("Blue · M1E3 Abrams #0 · 90% life · targets Red ZTQ-15 #11");
  });
});
