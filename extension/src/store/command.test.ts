import { describe, expect, it } from "vitest";
import { commandEntries, noteLineOf, notesOf } from "./command";
import { decision } from "@/test/agents";
import type { DecisionEntry } from "@/schemas/entities/agent";

const B1 = "11111111-1111-4111-8111-111111111111";
const STANCE = "8:54 stance: Tanks now attacking (were balanced) at the middle zone because we hold the middle zone; we have 1 near the left zone";
const BUY = "8:59 buy: Orders an air-defence vehicle (credits past 600 are spent): the army it wants is air defence 57 %, infantry 29 %, helicopters 9 %";

const at = (patch: Partial<DecisionEntry>, id = 1): DecisionEntry => ({ ...decision(id, B1), ...patch });
const snapshot = (timeS: number): DecisionEntry["snapshot"] => ({
  phase: "fighting",
  timeS,
  credits: 500,
  ownUnits: 10,
  pending: 0,
  enemies: 8,
  contacts: 3,
  objectives: { us: 1, them: 1, neutral: 1 },
  scores: null,
});

describe("the Command tab's notes (#768)", () => {
  it("reads a lite commander's note line: its time, tag, text and reasons", () => {
    expect(noteLineOf(STANCE)).toEqual({
      time: "8:54",
      line: { tag: "stance", text: "Tanks now attacking (were balanced) at the middle zone", reasons: ["we hold the middle zone", "we have 1 near the left zone"] },
    });
    expect(noteLineOf(BUY)!.line).toMatchObject({ tag: "buy", reasons: [] });
    expect(noteLineOf("I hold the bridge because it's the shortest way")).toBeNull();
    expect(noteLineOf("8:54 retreat: everyone")).toBeNull();
  });

  it("groups a text's note lines by time, and finds none in free text", () => {
    expect(notesOf(`${STANCE}\n8:54 zone: Infantry to the left zone\n${BUY}`)!.map((note) => [note.time, note.lines.length])).toEqual([
      ["8:54", 2],
      ["8:59", 1],
    ]);
    expect(notesOf("Hold the middle, then push right.")).toBeNull();
  });

  it("shows a lite record's notes newest first, each once, its plan with the newest, and skips a record that changed nothing", () => {
    const entries = commandEntries([
      at({ commander: "lite", rationale: STANCE, explanation: STANCE, plan: "tank: zone 2, attack-move", outcomes: [{ kind: "move", label: "Move T-90M #3", status: "admitted", error: null, refusedUnits: [] }] }, 1),
      at({ commander: "lite", rationale: "", explanation: "", outcomes: [{ kind: "move", label: "Move T-90M #3", status: "admitted", error: null, refusedUnits: [] }] }, 2),
      // its explanation keeps the older line: told once
      at({ commander: "lite", rationale: BUY, explanation: `${STANCE}\n${BUY}`, plan: "tank: zone 2; bought 1 air defence" }, 3),
    ]);
    expect(entries.map((entry) => [entry.time, entry.lines.map((line) => line.tag), entry.plan])).toEqual([
      ["8:59", ["buy"], "tank: zone 2; bought 1 air defence"],
      ["8:54", ["stance"], "tank: zone 2, attack-move"],
    ]);
  });

  it("shows another commander's words, then each order it sent with the game's answer", () => {
    const [entry] = commandEntries([
      at({
        snapshot: snapshot(125),
        rationale: "East masses armour on the right: Javelins to the right ridge.",
        explanation: "Javelins out-range the T-90s there.",
        plan: "Hold right, then push middle.",
        outcomes: [
          { kind: "move", label: "Attack-move Javelin Team #102 → (745, 990)", status: "admitted", error: null, refusedUnits: ["#106: destroyed"] },
          { kind: "buy", label: "Buy Abrams", status: "refused", error: "not enough credits", refusedUnits: [] },
        ],
      }),
    ]);
    expect(entry).toMatchObject({ time: "2:05", plan: "Hold right, then push middle.", why: "Javelins out-range the T-90s there." });
    expect(entry!.lines).toEqual([
      { tag: "says", text: "East masses armour on the right: Javelins to the right ridge.", reasons: [] },
      { tag: "admitted", text: "Attack-move Javelin Team #102 → (745, 990)", reasons: ["refused by #106: destroyed"] },
      { tag: "refused", text: "Buy Abrams", reasons: ["not enough credits"] },
    ]);
    // a failed decision says why; without a snapshot, its tick
    expect(commandEntries([at({ error: "The CLI timed out", rationale: "" })])[0]).toMatchObject({ time: "tick 10", lines: [{ tag: "error", text: "The CLI timed out" }] });
  });
});
