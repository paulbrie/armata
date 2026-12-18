import { afterEach, describe, expect, it, vi } from "vitest";
import { $home } from "@/store/subjects";
import { arenaApiClient } from "@/services/client/arena-api-client";
import { ARENA_POLL_MS, loadArena, stopArena, watchArena } from "@/store/actions/arena";

const series = {
  active: true,
  speed: 8,
  swap: true,
  maps: "small" as const,
  first: { name: "G1" },
  second: { name: "G2" },
  wins: { first: 3, second: 5 },
  draws: 1,
  failed: 0,
  current: { status: "playing" as const, room: "ARENA1", firstBlue: false, mapSize: "small" as const },
  recent: [{ winner: "second" as const, firstBlue: true, mapSize: "small" as const, finishedAt: "2026-12-14T16:00:00.000Z" }],
  createdAt: "2026-12-14T12:00:00.000Z",
};

describe("the home page's arena (#945)", () => {
  afterEach(() => {
    stopArena();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("reads the latest series' score, keeps it when a read fails, and reads it again while shown", async () => {
    vi.useFakeTimers();
    const read = vi.spyOn(arenaApiClient, "arena").mockResolvedValueOnce({ series }).mockRejectedValueOnce(new Error("down")).mockResolvedValue({ series: null });
    await watchArena();
    expect($home.getValue().arena).toMatchObject({ status: "ready", series: { wins: { first: 3, second: 5 } } });
    await vi.advanceTimersByTimeAsync(ARENA_POLL_MS);
    expect($home.getValue().arena).toMatchObject({ status: "failed", series: { wins: { first: 3, second: 5 } } });
    await vi.advanceTimersByTimeAsync(ARENA_POLL_MS);
    expect($home.getValue().arena).toEqual({ status: "ready", series: null });
    expect(read).toHaveBeenCalledTimes(3);
    stopArena();
    await vi.advanceTimersByTimeAsync(ARENA_POLL_MS * 2);
    expect(read).toHaveBeenCalledTimes(3);
    await loadArena();
    expect(read).toHaveBeenCalledTimes(4);
  });
});
