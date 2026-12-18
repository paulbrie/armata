import { describe, expect, it } from "vitest";
import { forward, paramCount, upgradeParams } from "../brain";
import { ARMATA_COMMANDER_NET } from "./commander-net";
import { sideFrame } from "./frame";
import { LINK_INPUTS, LINK_OUTPUTS, PilotLinks, allowedRequests } from "./links";
import { seedLinks } from "./trainer";
import { ARMATA_UNIT_NET } from "./unit-net";

const frame = sideFrame({ home: [0, 0], enemyHome: [1000, 0], mapSize: [1000, 1000] });
const read = (links: PilotLinks, id: number) => {
  const input = new Float32Array(LINK_INPUTS.length);
  links.read(id, input);
  return Array.from(input);
};

describe("pilot communication", () => {
  it("routes one step later to the nearest two, specialists and the commander", () => {
    const links = new PilotLinks("specialists");
    const silent = new Float32Array(6);
    links.send(1, "tank", [0, 0], Float32Array.of(-1, 1, 0.5, 0.25, 0.5, 1));
    links.send(4, "supply", [100, 0], silent);
    links.send(3, "infantry", [100, 0], silent);
    links.send(2, "transport", [0, 50], silent);
    links.send(5, "artillery", [500, 0], silent);
    links.send(6, "airDefense", [800, 0], silent);
    expect(read(links, 2).every((v) => !v)).toBe(true);
    links.advance(frame, new Set([1, 2, 3, 4, 5, 6]));
    expect(read(links, 2)[1]).toBe(1);
    expect(read(links, 2)[2]).toBeCloseTo(-0.05);
    expect(read(links, 3)[4]).toBe(0.5);
    expect(read(links, 4)[1]).toBe(0);
    expect(read(links, 2)[10]).toBe(0);
    expect(read(links, 5).slice(-3)).toEqual([1, 0, -0.5]);
    expect(read(links, 6)[10]).toBe(0.5);
    expect(Array.from(links.team)).toEqual([0.5, 1]);
    links.advance(frame, new Set([2]));
    expect(read(links, 2).every((v) => !v)).toBe(true);
    expect(Array.from(links.team)).toEqual([0, 0]);
  });

  it("averages signed signals, breaks ties by id and drops stale senders", () => {
    const links = new PilotLinks("peers");
    links.send(3, "tank", [100, 0], Float32Array.of(1, 1, 0, 0, 0.25, 0));
    links.send(1, "tank", [-500, 0], Float32Array.of(-0.5, 1, 0, 0, 0.5, 0));
    links.send(2, "tank", [0, 0], new Float32Array(6));
    links.send(4, "tank", [0, 0], Float32Array.of(-1, 1, 1, 1, 1, 1));
    links.advance(frame, new Set([1, 2, 3]));
    expect(read(links, 2).slice(0, 4)).toEqual([0.25, 1, 0, -0.5]);
    expect(read(links, 2)[10]).toBe(0.5);
    expect(Array.from(links.team)).toEqual([0.5, 0]);
  });

  it("filters unsupported calls, retains a request without a specialist and respects off", () => {
    const mask = allowedRequests({ hit: false, allies: 2, air: 1, ground: 0, nearObjective: true });
    expect(mask).toEqual([false, true, false, true, false]);
    for (const mode of ["specialists", "off"] as const) {
      const links = new PilotLinks(mode);
      links.send(1, "tank", [0, 0], new Float32Array(6).fill(1), mask);
      links.advance(frame, new Set([1]));
      expect(Array.from(links.team)).toEqual([mode === "off" ? 0 : 1, 0]);
      expect(read(links, 1).every((v) => !v)).toBe(true);
    }
  });

  it.each([8, 16, 32])("preserves pre-link decisions at hidden size %i", (hidden) => {
    for (const shape of [ARMATA_UNIT_NET, ARMATA_COMMANDER_NET]) {
      const unit = shape === ARMATA_UNIT_NET;
      const old = { inputs: shape.inputs - (unit ? 16 : 2), outputs: shape.outputs - (unit ? 6 : 0) };
      const weights = Array.from({ length: paramCount(hidden, old) }, (_, i) => Math.sin(i) / 8);
      const upgraded = Float32Array.from(upgradeParams(weights, hidden, shape)!);
      const run = (params: Float32Array, inputs: number, outputs: number) => {
        const result = new Float32Array(outputs);
        forward(params, hidden, new Float32Array(inputs).fill(0.5), new Float32Array(hidden), result);
        return Array.from(result);
      };
      const expected = run(Float32Array.from(weights), old.inputs, old.outputs);
      expect(run(upgraded, shape.inputs, shape.outputs)).toEqual([...expected, ...Array(unit ? LINK_OUTPUTS.length : 0).fill(0)]);
      if (unit) {
        seedLinks(upgraded, hidden);
        expect(run(upgraded, shape.inputs, shape.outputs).slice(0, old.outputs)).toEqual(expected);
        expect(() => seedLinks(upgraded, hidden)).toThrow();
      }
    }
  });
});
