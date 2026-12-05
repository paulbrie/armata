import { beforeEach, describe, expect, it } from "vitest";
import { $watch, initialWatchState } from "@/store/subjects";
import { handleWatchFrames, handleWatchKills, handleWatchStarting } from "@/store/handlers/watch";
import type { BattleFrame, BattleKill } from "@/lib/armata/sim/frames";

const kill = (tick: number): BattleKill => ({ tick, timeS: tick / 30, victim: { side: "blue", id: tick, kind: "us_hmmwv" }, killer: { side: "red", id: 6, kind: "ztq15" } });
const frame = (tick: number, kills?: BattleKill[]): BattleFrame => ({ tick, timeS: tick / 30, phase: "active", units: [], holders: {}, scores: {}, result: null, ...(kills ? { kills } : {}) });

describe("watch handlers: the kills", () => {
  beforeEach(() => $watch.next(initialWatchState()));

  it("gathers the kills the frames carry, then those the final report adds; a new watch starts with none", () => {
    handleWatchStarting("Scout · map 101", 1);
    handleWatchFrames([frame(30), frame(60, [kill(45)])]);
    handleWatchFrames([frame(90, [kill(80), kill(85)])]);
    handleWatchKills([kill(95)]);
    expect($watch.getValue().kills.map((item) => item.tick)).toEqual([45, 80, 85, 95]);
    expect($watch.getValue().frames).toHaveLength(3);
    handleWatchStarting("Scout · map 102", 1);
    expect($watch.getValue().kills).toEqual([]);
  });
});
