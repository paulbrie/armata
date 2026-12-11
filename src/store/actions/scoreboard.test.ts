import { beforeEach, describe, expect, it, vi } from "vitest";
import { $home, initialHomeState } from "@/store/subjects";
import { loadScoreboard } from "@/store/actions/scoreboard";
import { scoreboardApiClient } from "@/services/client/scoreboard-api-client";
import { ApiError } from "@/services/client/base-api-client";

const board = { champion: null, claude: { games: 3, won: 1, lost: 1, drawn: 1, decisions: 10, medianMs: 4500 } };

describe("the home page's scoreboard (#868)", () => {
  beforeEach(() => $home.next(initialHomeState()));

  it("reads the board; unreadable, says so and keeps one read before", async () => {
    vi.spyOn(scoreboardApiClient, "board").mockResolvedValueOnce(board);
    await loadScoreboard();
    expect($home.getValue().scoreboard).toEqual({ status: "ready", board });
    vi.spyOn(scoreboardApiClient, "board").mockRejectedValueOnce(new ApiError("Too many requests", 429, "rate_limited"));
    await loadScoreboard();
    expect($home.getValue().scoreboard).toEqual({ status: "failed", board });
  });
});
