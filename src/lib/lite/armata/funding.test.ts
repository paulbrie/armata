import { describe, expect, it } from "vitest";
import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import { fundedSource } from "./funding";

const source = (key: string): WasmMapSource => ({
  key,
  side: "blue",
  player: "blue-1",
  scenario: JSON.stringify({ skirmish: { rules: { credits_per_minute: 200, ai_income_bonus_percent: 30 } }, map: {} }),
  replay: "[]",
  tick: 0,
  briefing: {},
});

describe("East's income (#733)", () => {
  it("takes the built-in AI's income bonus out of the battle's rules when funding is equal, and leaves Armata's as it is", () => {
    const map = source("101:medium");
    expect(fundedSource({ funding: "armata" }, map)).toBe(map);
    const even = fundedSource({ funding: "equal" }, map);
    expect(JSON.parse(even.scenario).skirmish.rules).toEqual({ credits_per_minute: 200, ai_income_bonus_percent: 0 });
    expect(even.replay).toBe(map.replay);
    // started afresh (its recording no longer matches it)
    expect(even.fresh).toBe(true);
    expect(map.fresh).toBeUndefined();
    // made once per map
    expect(fundedSource({ funding: "equal" }, map)).toBe(even);
  });
});
