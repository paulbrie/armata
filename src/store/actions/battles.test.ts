import { beforeEach, describe, expect, it, vi } from "vitest";
import { $battleReview, $battles, initialBattleReviewState, initialBattlesState } from "@/store/subjects";
import { DETAIL_LOADS_AT_ONCE, loadBattles, loadDecisionDetail, loadDecisionDetails, loadMoreBattles, openBattle } from "@/store/actions/battles";
import { battlesApiClient } from "@/services/client/battles-api-client";
import { ApiError } from "@/services/client/base-api-client";
import type { BattleSummary } from "@/schemas/api/battles";
import { battle, decision } from "@/test/agents";

const B1 = "11111111-1111-4111-8111-111111111111";
const B2 = "22222222-2222-4222-8222-222222222222";
const AGENT = "6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f";

const summary = (id: string, startedAt: string): BattleSummary => ({
  ...battle(id),
  startedAt,
  agentName: "Claude",
  commander: "claude",
  decisions: 3,
  failed: 1,
  ordersSent: 5,
  ordersAdmitted: 4,
});

describe("battles actions (#457)", () => {
  beforeEach(() => {
    $battles.next(initialBattlesState());
    $battleReview.next(initialBattleReviewState());
    vi.restoreAllMocks();
  });

  it("lists the battles, one agent's when asked, then the older page", async () => {
    const list = vi
      .spyOn(battlesApiClient, "list")
      .mockResolvedValueOnce({ battles: [summary(B2, "2026-12-07T20:00:00.000Z")], more: true, next: `2026-12-07 20:00:00.123456+00|${B2}` })
      .mockResolvedValueOnce({ battles: [summary(B1, "2026-12-07T19:00:00.000Z")], more: false, next: null });
    await loadBattles({ agentId: AGENT });
    expect(list).toHaveBeenLastCalledWith({ agent: AGENT });
    expect($battles.getValue()).toMatchObject({ status: "ready", agentId: AGENT, more: true, list: [{ id: B2 }] });

    await loadMoreBattles();
    // the server's cursor, as it was given (#459)
    expect(list).toHaveBeenLastCalledWith({ agent: AGENT, cursor: `2026-12-07 20:00:00.123456+00|${B2}` });
    expect($battles.getValue()).toMatchObject({ more: false, loadingMore: false, list: [{ id: B2 }, { id: B1 }] });
    // nothing more to load
    await loadMoreBattles();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("sends an expired session to sign in again, and keeps another failure's message", async () => {
    vi.spyOn(battlesApiClient, "list")
      .mockRejectedValueOnce(new ApiError("Not signed in", 401, "unauthorized"))
      .mockRejectedValueOnce(new ApiError("x", 0, "network_error"));
    const navigate = vi.fn();
    await loadBattles({ navigate });
    expect(navigate).toHaveBeenCalledWith("/login?next=%2Fbattles");
    await loadBattles();
    expect($battles.getValue()).toMatchObject({ status: "error", error: expect.stringMatching(/reach the server/) });
  });

  it("opens a battle with its decisions, and loads what a decision saw once", async () => {
    vi.spyOn(battlesApiClient, "review").mockResolvedValue({
      battle: summary(B1, "2026-12-07T19:00:00.000Z"),
      decisions: [decision(1, B1), decision(2, B1)],
    });
    await openBattle(B1);
    expect($battleReview.getValue()).toMatchObject({ battleId: B1, status: "ready", battle: { id: B1 }, decisions: [{ id: 1 }, { id: 2 }] });

    const detail = vi.spyOn(battlesApiClient, "decision").mockResolvedValue({ situation: { tick: 20 }, orders: [{ kind: "ready" }], generalInstructions: "Prefer helicopters" });
    await loadDecisionDetail(2);
    await loadDecisionDetail(2);
    expect(detail).toHaveBeenCalledTimes(1);
    expect(detail).toHaveBeenCalledWith(B1, 2);
    expect($battleReview.getValue().details["2"]).toEqual({ status: "ready", situation: { tick: 20 }, orders: [{ kind: "ready" }], generalInstructions: "Prefer helicopters", error: null });

    // another battle: what the last one held goes
    vi.spyOn(battlesApiClient, "review").mockRejectedValueOnce(new ApiError("Battle not found", 404, "not_found"));
    await openBattle(B2);
    expect($battleReview.getValue()).toMatchObject({ battleId: B2, status: "error", error: "Battle not found", decisions: [], details: {} });
  });

  it("tries a decision's detail again after a failure", async () => {
    vi.spyOn(battlesApiClient, "review").mockResolvedValue({ battle: summary(B1, "2026-12-07T19:00:00.000Z"), decisions: [decision(1, B1)] });
    await openBattle(B1);
    const detail = vi
      .spyOn(battlesApiClient, "decision")
      .mockRejectedValueOnce(new ApiError("Decision not found", 404, "not_found"))
      .mockResolvedValueOnce({ situation: null, orders: [], generalInstructions: "" });
    await loadDecisionDetail(1);
    expect($battleReview.getValue().details["1"]).toMatchObject({ status: "error", error: "Decision not found" });
    await loadDecisionDetail(1);
    expect(detail).toHaveBeenCalledTimes(2);
    expect($battleReview.getValue().details["1"]!.status).toBe("ready");
  });

  it("opens all a few at a time, skipping those it holds, and stops for another battle (#458)", async () => {
    const ids = Array.from({ length: 10 }, (_, i) => i + 1);
    vi.spyOn(battlesApiClient, "review").mockResolvedValue({ battle: summary(B1, "2026-12-07T19:00:00.000Z"), decisions: ids.map((id) => decision(id, B1)) });
    await openBattle(B1);
    let inFlight = 0;
    let most = 0;
    const detail = vi.spyOn(battlesApiClient, "decision").mockImplementation(async () => {
      most = Math.max(most, ++inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight--;
      return { situation: null, orders: [], generalInstructions: "" };
    });
    await loadDecisionDetail(3);
    await loadDecisionDetails(ids);
    expect(most).toBe(DETAIL_LOADS_AT_ONCE);
    expect(detail).toHaveBeenCalledTimes(10); // 3 once
    expect(Object.values($battleReview.getValue().details).every((held) => held.status === "ready")).toBe(true);

    // another battle opened meanwhile: the rest aren't asked for
    $battleReview.next(initialBattleReviewState());
    await openBattle(B1);
    detail.mockClear();
    const all = loadDecisionDetails(ids);
    vi.spyOn(battlesApiClient, "review").mockResolvedValue({ battle: summary(B2, "2026-12-07T20:00:00.000Z"), decisions: [] });
    await openBattle(B2);
    await all;
    expect(detail).toHaveBeenCalledTimes(DETAIL_LOADS_AT_ONCE); // the first round, already asked for
    expect(detail.mock.calls.every(([battleId]) => battleId === B1)).toBe(true);
    expect($battleReview.getValue()).toMatchObject({ battleId: B2, details: {} });
  });
});
