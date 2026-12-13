import { describe, expect, it } from "vitest";
import { ANNOTATIONS_MAX } from "@/lib/armata/annotations";
import { ARMATA_KINDS } from "./kinds";
import { liteAnnotations, type AnnotatedSeat } from "./annotations";
import type { UnitChoice } from "./seat";

const own = (id: number) => ({ id, owner: 0, kind: "x", position: [0, 0, 0] as [number, number, number], hp: 100, memberHp: [], state: "idle" });

function seatOf(units: { id: number; intent: UnitChoice; kind: (typeof ARMATA_KINDS)[number]; order?: string }[]): AnnotatedSeat {
  return {
    decisions: new Map(units.map((unit) => [unit.id, { intent: unit.intent }])),
    kindOf: (id) => units.find((unit) => unit.id === id)?.kind ?? null,
    orderOf: (id) => units.find((unit) => unit.id === id)?.order ?? null,
    kindOrders: ARMATA_KINDS.map(() => ({ zone: 1, stance: 0.5 })) as never,
  };
}

const context = { units: { eastern_t_90: { name: "T-90M" } } as never, home: [120, 1700] as [number, number] };

describe("a Training network's battle for watchers (#945)", () => {
  it("puts its commander's word at our entry, and over its units their choice, engaging first with an arrow to the enemy", () => {
    const seat = seatOf([
      { id: 5, intent: "go", kind: "tank" },
      { id: 3, intent: "engage", kind: "tank", order: "attack:7" },
      { id: 4, intent: "back", kind: "infantry" },
      { id: 6, intent: "engage", kind: "artillery", order: "stop" },
    ]);
    const view = { own: [own(3), own(4), own(5), own(6), own(9)], identified: [{ id: 7, kind: "eastern_t_90", position: [0, 0, 0] as [number, number, number] }] };
    expect(liteAnnotations(seat, view, context, "buy: a tank")).toEqual([
      { id: "commander", text: "Commander: buy: a tank", at: [120, 1700] },
      { id: "unit-3", text: "engage T-90M #7", unit: 3, to: { unit: 7 } },
      // engaging nothing identified (yet): no arrow
      { id: "unit-6", text: "engage", unit: 6 },
      { id: "unit-4", text: "fall back", unit: 4 },
      { id: "unit-5", text: "go: middle zone", unit: 5 },
    ]);
  });

  it("shows no more than the server keeps up, and no commander's word before it said one", () => {
    const units = Array.from({ length: 20 }, (_, i) => ({ id: i + 1, intent: "hold" as const, kind: "tank" as const }));
    const notes = liteAnnotations(seatOf(units), { own: units.map((unit) => own(unit.id)), identified: [] }, context, null);
    expect(notes).toHaveLength(ANNOTATIONS_MAX);
    expect(notes.every((note) => note.unit !== undefined && note.text === "hold")).toBe(true);
  });

  it("over a unit an expert plays, the expert's reason (an engagement keeps its target's name)", () => {
    const seat: AnnotatedSeat = {
      ...seatOf([
        { id: 1, intent: "back", kind: "helicopter" },
        { id: 2, intent: "engage", kind: "helicopter", order: "attack:7" },
      ]),
      reasonOf: (id) => (id === 1 ? "missile incoming: pulling back" : "enemy 1.2 km: closing to firing range"),
    };
    const view = { own: [own(1), own(2)], identified: [{ id: 7, kind: "eastern_t_90", position: [0, 0, 0] as [number, number, number] }] };
    expect(liteAnnotations(seat, view, context, null).map((note) => note.text)).toEqual(["engage T-90M #7", "missile incoming: pulling back"]);
  });
});
