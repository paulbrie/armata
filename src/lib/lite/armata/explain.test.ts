import { describe, expect, it } from "vitest";
import { forward, paramCount } from "../brain";
import { ARMATA_COMMANDER_NET, BUY_BASE, COMMANDER_FEATURES, kindOrdersOf, RESELL_OUT, ZONES } from "./commander-net";
import { explainDecision } from "./explain";
import { ARMATA_KINDS as KINDS } from "./kinds";

const HIDDEN = 2;
const feature = (name: string) => COMMANDER_FEATURES.indexOf(name as (typeof COMMANDER_FEATURES)[number]);
const TANK = KINDS.indexOf("tank");

/**
 * A commander whose first hidden neuron reads only "East near the middle zone", and whose tanks go to the middle zone
 * by it; its second reads only its credits, and makes it want tanks to buy and resell.
 */
function network() {
  const params = new Float32Array(paramCount(HIDDEN, ARMATA_COMMANDER_NET));
  const inputs = ARMATA_COMMANDER_NET.inputs;
  params[0 * inputs + feature("zone 2 enemies near")] = 3;
  params[1 * inputs + feature("credits")] = 3;
  const row = (output: number) => inputs * HIDDEN + output * (HIDDEN + 1);
  // tanks: the middle zone by the first neuron, attack by the first too
  params[row(TANK * (ZONES + 1) + 1) + 0] = 2;
  params[row(TANK * (ZONES + 1) + ZONES) + 0] = 2;
  // the tank's buying score and resell by the second
  params[row(BUY_BASE + TANK) + 1] = 2;
  params[row(RESELL_OUT) + 1] = 2;
  return params;
}

function decide(params: Float32Array, set: Record<string, number>) {
  const input = new Float32Array(ARMATA_COMMANDER_NET.inputs);
  input[0] = 1;
  for (const [name, value] of Object.entries(set)) input[feature(name)] = value;
  const output = new Float32Array(ARMATA_COMMANDER_NET.outputs);
  forward(params, HIDDEN, input, new Float32Array(HIDDEN), output);
  return { input, output, orders: kindOrdersOf(output, ZONES) };
}

const have = KINDS.map((kind) => (kind === "tank" ? 2 : 0));

describe("the commander's decisions in words", () => {
  it("says where a kind goes, how sure, and the input that drove it", () => {
    const params = network();
    const { input, output, orders } = decide(params, { "zone 2 enemies near": 0.8, "zone 1 ours near": 0.4 });
    const before = KINDS.map(() => ({ zone: 0, stance: 0 }));
    const note = explainDecision({ params, hidden: HIDDEN, input, output, timeS: 120, before, after: orders, zones: 3, have, purchase: null, forced: false, resold: null });
    expect(note.timeS).toBe(120);
    expect(note.lines).toEqual([
      {
        tag: "zone",
        kind: "tank",
        text: "Tanks to the middle zone (from the left), attacking, clearly",
        // our units near the left zone change nothing: not a reason
        reasons: ["East has 4 near the middle zone"],
      },
    ]);
  });

  it("tells only what changed, and only of the kinds it fields", () => {
    const params = network();
    const { input, output, orders } = decide(params, { "zone 2 enemies near": 0.8 });
    const note = explainDecision({ params, hidden: HIDDEN, input, output, timeS: 125, before: orders, after: orders, zones: 3, have, purchase: null, forced: false, resold: null });
    expect(note.lines).toEqual([]);
    const first = explainDecision({ params, hidden: HIDDEN, input, output, timeS: 0, before: null, after: orders, zones: 3, have, purchase: null, forced: false, resold: null });
    // the first word: every kind it fields (tanks only), none of the others
    expect(first.lines.map((line) => line.text)).toEqual(["Tanks to the middle zone, attacking, clearly"]);
    // a kind fielded later (never told: null) is told whole then, though its order didn't change
    const later = explainDecision({ params, hidden: HIDDEN, input, output, timeS: 200, before: orders.map(() => null), after: orders, zones: 3, have, purchase: null, forced: false, resold: null });
    expect(later.lines.map((line) => line.text)).toEqual(["Tanks to the middle zone, attacking, clearly"]);
  });

  it("says why it bought and resold, and is the same every time", () => {
    const params = network();
    const { input, output, orders } = decide(params, { credits: 0.65 });
    const decision = { params, hidden: HIDDEN, input, output, timeS: 60, before: orders, after: orders, zones: 3, have, purchase: { kind: "tank" as const, counters: null }, forced: true, resold: "tank" as const };
    const note = explainDecision(decision);
    expect(note.lines[0]).toMatchObject({ tag: "buy", reasons: ["650 credits in hand"] });
    expect(note.lines[0]!.text).toMatch(/^Orders a tank \(credits past 600 are spent\): the army it wants is tanks \d+ %/);
    expect(note.lines[1]).toEqual({ tag: "resell", kind: "tank", text: "Resold a tank, idle", reasons: ["650 credits in hand"] });
    const counter = explainDecision({ ...decision, purchase: { kind: "airDefense", counters: "aircraft" }, resold: null });
    expect(counter.lines[0]).toMatchObject({ tag: "counter", text: "Orders an air-defence vehicle to answer East's jets" });
    expect(explainDecision(decision)).toEqual(note);
  });

  it("tells a kind split across the zones as its split (#733)", () => {
    const params = network();
    const { input, output, orders } = decide(params, { "zone 2 enemies near": 0.8 });
    const after = orders.map((order, k) => (k === TANK ? { ...order, shares: [0.05, 0.6, 0.35] } : order));
    const note = explainDecision({ params, hidden: HIDDEN, input, output, timeS: 30, before: null, after, zones: 3, have, purchase: null, forced: false, resold: null, split: true });
    expect(note.lines[0]!.text).toBe("Tanks split: middle 60 %, right 35 %, attacking");
    // the same split a word later: nothing to tell; a quarter moved: told again
    const before = after.map((order) => ({ ...order }));
    expect(explainDecision({ params, hidden: HIDDEN, input, output, timeS: 35, before, after, zones: 3, have, purchase: null, forced: false, resold: null, split: true }).lines).toEqual([]);
    const moved = after.map((order, k) => (k === TANK ? { ...order, shares: [0.05, 0.3, 0.65] } : order));
    expect(explainDecision({ params, hidden: HIDDEN, input, output, timeS: 40, before, after: moved, zones: 3, have, purchase: null, forced: false, resold: null, split: true }).lines[0]!.text).toBe(
      "Tanks split: right 65 %, middle 30 %, attacking",
    );
  });
});

