import { batch } from "subjecto";
import { $battleReview, $battles, initialBattleReviewState } from "@/store/subjects";
import { agentsErrorMessage } from "@/store/handlers/agents";
import type { BattleReviewResponse, BattleSummary, DecisionDetailResponse } from "@/schemas/api/battles";

// $battles and $battleReview: the battles' review (#457). No I/O here.

export function handleBattlesLoading(agentId: string | null): void {
  batch(() => {
    const state = $battles.getValue();
    if (state.agentId !== agentId) state.list = [];
    state.agentId = agentId;
    state.status = "loading";
    state.error = null;
  });
}

export function handleBattlesLoaded(list: BattleSummary[], more: boolean, next: string | null): void {
  batch(() => {
    const state = $battles.getValue();
    state.list = list;
    state.more = more;
    state.next = next;
    state.status = "ready";
    state.error = null;
  });
}

export function handleMoreBattlesLoading(loading: boolean): void {
  $battles.getValue().loadingMore = loading;
}

/** The next page: appended, without the ones already listed. */
export function handleMoreBattlesLoaded(list: BattleSummary[], more: boolean, next: string | null): void {
  batch(() => {
    const state = $battles.getValue();
    const known = new Set(state.list.map((battle) => battle.id));
    state.list.push(...list.filter((battle) => !known.has(battle.id)));
    state.more = more;
    state.next = next;
    state.loadingMore = false;
  });
}

export function handleBattlesFailed(error: unknown): void {
  batch(() => {
    const state = $battles.getValue();
    state.status = state.status === "ready" ? "ready" : "error";
    state.loadingMore = false;
    state.error = agentsErrorMessage(error);
  });
}

/** Another battle opens: what the last one held goes. */
export function handleBattleOpening(battleId: string): void {
  const state = $battleReview.getValue();
  if (state.battleId !== battleId) $battleReview.next({ ...initialBattleReviewState(), battleId, status: "loading" });
  else {
    batch(() => {
      state.status = "loading";
      state.error = null;
    });
  }
}

export function handleBattleLoaded(battleId: string, review: BattleReviewResponse): void {
  batch(() => {
    const state = $battleReview.getValue();
    if (state.battleId !== battleId) return;
    state.battle = review.battle;
    state.decisions = review.decisions;
    state.status = "ready";
    state.error = null;
  });
}

export function handleBattleFailed(battleId: string, error: unknown): void {
  batch(() => {
    const state = $battleReview.getValue();
    if (state.battleId !== battleId) return;
    state.status = state.status === "ready" ? "ready" : "error";
    state.error = agentsErrorMessage(error);
  });
}

export function handleDecisionDetailLoading(decisionId: number): void {
  $battleReview.getValue().details[String(decisionId)] = { status: "loading", situation: null, orders: [], generalInstructions: "", error: null };
}

export function handleDecisionDetailLoaded(battleId: string, decisionId: number, detail: DecisionDetailResponse): void {
  const state = $battleReview.getValue();
  if (state.battleId !== battleId) return;
  state.details[String(decisionId)] = { status: "ready", situation: detail.situation, orders: detail.orders, generalInstructions: detail.generalInstructions, error: null };
}

export function handleDecisionDetailFailed(battleId: string, decisionId: number, error: unknown): void {
  const state = $battleReview.getValue();
  if (state.battleId !== battleId) return;
  state.details[String(decisionId)] = { status: "error", situation: null, orders: [], generalInstructions: "", error: agentsErrorMessage(error) };
}
