import { describe, expect, it } from "vitest";
import { laneText } from "@/components/lab/core-list";
import { battleTime, clock } from "@/components/lab/format";
import type { LaneProgress } from "@/store/types";

const lane = (overrides: Partial<LaneProgress>): LaneProgress => ({
  slot: 0,
  state: "playing",
  seed: "3",
  timeS: 400,
  maxS: 1860,
  us: 120,
  them: 80,
  games: 0,
  ...overrides,
});

describe("a core's line", () => {
  it("tells the game under way: map, battle clock of its longest, score, games done", () => {
    expect(laneText(lane({}))).toBe("map 3 · 6:40 of 31:00 · 120–80");
    expect(laneText(lane({ games: 4 }))).toBe("map 3 · 6:40 of 31:00 · 120–80 · 4 done");
  });

  it("or why there is none", () => {
    expect(laneText(lane({ state: "loading", seed: null }))).toBe("loading Armata's engine…");
    expect(laneText(lane({ state: "idle", seed: null }))).toBe("ready");
    expect(laneText(lane({ state: "idle", games: 2 }))).toBe("between games · 2 done");
  });

  it("reads seconds as m:ss", () => {
    expect(clock(0)).toBe("0:00");
    expect(clock(59.6)).toBe("1:00");
    expect(clock(1860)).toBe("31:00");
    expect(battleTime(400)).toBe("6:40");
    expect(battleTime(undefined)).toBe("–");
  });
});
