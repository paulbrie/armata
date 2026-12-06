import { describe, expect, it } from "vitest";
import { rawSampleViews, sampleContext } from "@/lib/armata/fixtures";
import { PlainViewSchema } from "@/schemas/armata/view";
import { frameOf, roundsOf, sceneOf, thin, killKey, killsOf, reportOf } from "@/lib/armata/sim/frames";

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
    expect(scene.kinds.rifle_squad).toEqual({ name: "Rifle Squad", category: "inf", sightM: 600 });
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

describe("frameOf: ammunition and who is seen (#425)", () => {
  const context = sampleContext();
  const unit = (id: number, kind: string, x: number, y: number) => ({ id, owner: 0, kind, position: [x, y, 0], hp: 100, state: "idle" });
  const blueRaw = (rounds: (number | null)[]) => ({
    tick: 10,
    own: [
      { ...unit(1, "rifle_squad", 100, 100), mounts: [{ ammo: rounds }, { ammo: [null] }] },
      { ...unit(2, "rifle_squad", 200, 100), mounts: [{ ammo: [null] }] },
    ],
    // a red unit where red's #900 stands (the handle isn't its id), and one nowhere near any
    identified: [
      { id: 3, kind: "rifle_squad", position: [500.2, 400.1, 0] },
      { id: 4, kind: "rifle_squad", position: [1500, 1400, 0] },
    ],
  });
  const red = PlainViewSchema.parse({ tick: 10, own: [unit(900, "rifle_squad", 500, 400), unit(901, "rifle_squad", 900, 900)] });

  it("reads rounds left per unit, limited kinds only", () => {
    expect(roundsOf(blueRaw([30.0, 12.0]))).toEqual(new Map([[1, 42]]));
    expect(roundsOf({ tick: 1 })).toEqual(new Map());
    expect(roundsOf("not a view")).toEqual(new Map());
  });

  it("gives ammunition as a share of the most rounds seen, and marks the units the other side identified", () => {
    const most = new Map<string, number>();
    const frameAt = (rounds: (number | null)[]) => {
      const raw = blueRaw(rounds);
      return frameOf(context, [{ side: "blue", view: PlainViewSchema.parse(raw), raw }, { side: "red", view: red }], most);
    };
    const full = frameAt([40, 20]);
    expect(full.units.find((u) => u.id === 1)).toMatchObject({ ammo: 100 });
    // unlimited weapons: no ammunition at all
    expect(full.units.find((u) => u.id === 2)?.ammo).toBeUndefined();
    expect(frameAt([10, 5]).units.find((u) => u.id === 1)?.ammo).toBe(25);
    expect(full.units.filter((u) => u.seen).map((u) => `${u.side}:${u.id}`)).toEqual(["red:900"]);
  });
});

describe("frameOf: who aims at whom (#425)", () => {
  const context = sampleContext();
  const unit = (id: number, kind: string, x: number, y: number) => ({ id, owner: 0, kind, position: [x, y, 0], hp: 100, state: "idle" });
  it("finds each mount's target: an identified enemy by the view's handle, a contact's centre, a ground point, each once", () => {
    const raw = {
      tick: 10,
      own: [
        {
          ...unit(1, "rifle_squad", 100, 100),
          mounts: [
            { ammo: [10], target: { kind: "identified", id: 3, point: null } },
            { ammo: [5], target: { kind: "identified", id: 3, point: null } },
            { ammo: [5], target: { kind: "contact", id: 8, point: null } },
          ],
        },
        { ...unit(2, "rifle_squad", 200, 100), mounts: [{ ammo: [null], target: { kind: "ground", id: null, point: [640.04, 720, 0] } }] },
        { ...unit(4, "rifle_squad", 300, 100), mounts: [{ ammo: [null], target: null }, { ammo: [null] }] },
      ],
      identified: [{ id: 3, kind: "rifle_squad", position: [500, 400, 0] }],
      contacts: [{ id: 8, center: [900.04, 880, 0], radius: 60 }],
    };
    const red = PlainViewSchema.parse({ tick: 10, own: [unit(900, "rifle_squad", 500, 400)] });
    const frame = frameOf(context, [
      { side: "blue", view: PlainViewSchema.parse(raw), raw },
      { side: "red", view: red },
    ]);
    const blue = (id: number) => frame.units.find((u) => u.side === "blue" && u.id === id);
    expect(blue(1)?.targets).toEqual([
      { kind: "unit", side: "red", id: 900, x: 500, y: 400 },
      { kind: "contact", x: 900, y: 880 },
    ]);
    expect(blue(2)?.targets).toEqual([{ kind: "ground", x: 640, y: 720 }]);
    expect(blue(4)?.targets).toBeUndefined();
  });
});

describe("thin", () => {
  it("keeps the first and last points and those far enough apart", () => {
    expect(thin([[0, 0], [1, 0], [2, 0], [30, 0], [31, 0]], 10)).toEqual([[0, 0], [30, 0], [31, 0]]);
  });
});

describe("killsOf (who destroyed whom, from the match report)", () => {
  const view = (events: unknown[]) => ({ tick: 900, skirmish: { phase: "active", report: { totals: [], events } } });
  it("reads the kills of a view's report, in time order, with the unit credited (or none)", () => {
    const kills = killsOf({ tickHz: 30 }, view([
      { kind: "spawn", tick: 10, side: "blue", unitId: 4, unitKind: "us_hmmwv", owner: 1, amount: 50, victimCost: null, killer: null },
      { kind: "kill", tick: 600, side: "blue", unitId: 4, unitKind: "us_hmmwv", owner: 1, amount: null, victimCost: 50, killer: { side: "red", unitId: 6, unitKind: "ztq15", owner: 2, cost: 300 } },
      { kind: "kill", tick: 300, side: "red", unitId: 9, unitKind: "rifle", owner: 2, amount: null, victimCost: 90, killer: null },
    ]));
    expect(kills).toEqual([
      { tick: 300, timeS: 10, victim: { side: "red", id: 9, kind: "rifle" }, killer: null },
      { tick: 600, timeS: 20, victim: { side: "blue", id: 4, kind: "us_hmmwv" }, killer: { side: "red", id: 6, kind: "ztq15" } },
    ]);
    expect(killKey(kills[0]!)).toBe("300:red:9");
  });

  it("finds none without a report (or in a view it can't read)", () => {
    expect(killsOf({ tickHz: 30 }, { tick: 1, skirmish: { phase: "active", report: null } })).toEqual([]);
    expect(killsOf({ tickHz: 30 }, null)).toEqual([]);
    expect(killsOf({ tickHz: 30 }, { skirmish: { report: { events: "nope" } } })).toEqual([]);
  });
});

describe("reportOf (a test game's match report in short)", () => {
  const view = (events: unknown[]) => ({ tick: 900, skirmish: { phase: "active", report: { totals: [], events } } });
  const spawn = { kind: "spawn", tick: 10, side: "blue", unitId: 4, unitKind: "us_hmmwv", owner: 1, amount: 50, victimCost: null, killer: null };
  const kill = { kind: "kill", tick: 600, side: "blue", unitId: 4, unitKind: "us_hmmwv", owner: 1, amount: null, victimCost: 50, killer: { side: "red", unitId: 6, unitKind: "ztq15", owner: 2, cost: 300 } };
  it("counts each kind of event by side and name, and who killed whom, each event once across the views", () => {
    const units = { us_hmmwv: { name: "M1151 HMMWV" } } as unknown as Parameters<typeof reportOf>[0]["units"];
    const report = reportOf({ units }, [view([spawn, kill]), view([kill]), null]);
    expect(report).toEqual({
      events: { spawn: { blue: { "M1151 HMMWV": 1 } }, kill: { blue: { "M1151 HMMWV": 1 } } },
      kills: { "red ztq15 → blue M1151 HMMWV": 1 },
    });
  });
});
