import { describe, expect, it } from "vitest";
import { clampDecisionText, CommanderDecisionSchema, UNIT_LABEL_MAX, type CommanderDecision } from "@/schemas/armata/orders";
import { UnitNotes } from "./unit-notes";

const decision = (over: Partial<CommanderDecision>): CommanderDecision => ({ plan: "hold the middle", rationale: "", orders: [], reply: "", ...over });
const situation = (own: number[], enemies: { id: number; name: string }[] = []) => ({ own: own.map((id) => ({ id })) as never, enemies: enemies as never });

describe("a Claude commander's units for watchers (#945)", () => {
  it("shows each unit's label, else its order in words, the latest first, with an arrow to what it attacks", () => {
    const notes = new UnitNotes();
    notes.take(decision({ orders: [{ kind: "move", units: [1, 2], goal: [100, 200] }] }), situation([1, 2, 3]));
    notes.take(
      decision({
        plan: "push left",
        orders: [{ kind: "attack", units: [3], target: { kind: "identified", id: 9 } }],
        labels: [
          { unit: 3, text: "killing the T-90 before it reaches the zone" },
          { unit: 2, text: "screening the left flank" },
        ],
      }),
      situation([1, 2, 3], [{ id: 9, name: "T-90M" }]),
    );
    expect(notes.notes(situation([1, 2, 3], [{ id: 9, name: "T-90M" }]), [10, 20])).toEqual([
      { id: "plan", text: "Plan: push left", at: [10, 20] },
      { id: "unit-2", text: "screening the left flank", unit: 2 },
      { id: "unit-3", text: "killing the T-90 before it reaches the zone", unit: 3, to: { unit: 9 } },
      { id: "unit-1", text: "moving", unit: 1 },
    ]);
    // a unit lost goes; an enemy out of sight keeps the note, without its arrow
    expect(notes.notes(situation([1, 3]), [10, 20]).map((note) => [note.id, note.to])).toEqual([
      ["plan", undefined],
      ["unit-3", undefined],
      ["unit-1", undefined],
    ]);
  });

  it("names an attack's target without a label, and a label too long or malformed never costs the orders", () => {
    const notes = new UnitNotes();
    notes.take(decision({ orders: [{ kind: "attack", units: [4], target: { kind: "identified", id: 7 } }] }), situation([4], [{ id: 7, name: "BMP-3" }]));
    expect(notes.notes(situation([4], [{ id: 7, name: "BMP-3" }]), [0, 0])[1]).toEqual({ id: "unit-4", text: "attack BMP-3 #7", unit: 4, to: { unit: 7 } });
    const raw = { plan: "p", rationale: "r", orders: [{ kind: "stop", units: [1] }], reply: "", labels: [{ unit: 1, text: "x".repeat(200) }, { unit: "two", text: "bad" }, { unit: -1, text: "bad" }, null] };
    const parsed = CommanderDecisionSchema.parse(clampDecisionText(raw));
    expect(parsed.orders).toHaveLength(1);
    expect(parsed.labels).toHaveLength(1);
    expect(parsed.labels![0]!.text.length).toBe(UNIT_LABEL_MAX);
    expect(CommanderDecisionSchema.parse(clampDecisionText({ ...raw, labels: "none" })).labels).toEqual([]);
  });
});
