import { $battleReview, $battles } from "@/store/subjects";
import {
  handleBattleFailed,
  handleBattleLoaded,
  handleBattleOpening,
  handleBattlesFailed,
  handleBattlesLoaded,
  handleBattlesLoading,
  handleDecisionDetailFailed,
  handleDecisionDetailLoaded,
  handleDecisionDetailLoading,
  handleMoreBattlesLoaded,
  handleMoreBattlesLoading,
} from "@/store/handlers/battles";
import { battlesApiClient } from "@/services/client/battles-api-client";
import { ApiError } from "@/services/client/base-api-client";
import type { Navigate } from "@/store/actions/auth";

/** #457: the battles, newest first (`agentId`: one AI's only). A 401 goes to sign in again, back to `next`. */
export async function loadBattles(options: { agentId?: string | null; navigate?: Navigate; next?: string } = {}): Promise<void> {
  const agentId = options.agentId ?? null;
  handleBattlesLoading(agentId);
  try {
    const { battles, more } = await battlesApiClient.list({ agent: agentId });
    if ($battles.getValue().agentId !== agentId) return;
    handleBattlesLoaded(battles, more);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      options.navigate?.(`/login?next=${encodeURIComponent(options.next ?? "/battles")}`);
      return;
    }
    handleBattlesFailed(error);
  }
}

/** The page of older battles after the last one listed. */
export async function loadMoreBattles(): Promise<void> {
  const { list, more, loadingMore, agentId } = $battles.getValue();
  if (!more || loadingMore || !list.length) return;
  handleMoreBattlesLoading(true);
  try {
    const page = await battlesApiClient.list({ agent: agentId, before: list.at(-1)!.startedAt });
    if ($battles.getValue().agentId !== agentId) return handleMoreBattlesLoading(false);
    handleMoreBattlesLoaded(page.battles, page.more);
  } catch (error) {
    handleBattlesFailed(error);
  }
}

/** #457: a battle and every decision in it (again, for one still being played). */
export async function openBattle(battleId: string, options: { navigate?: Navigate } = {}): Promise<void> {
  handleBattleOpening(battleId);
  try {
    handleBattleLoaded(battleId, await battlesApiClient.review(battleId));
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      options.navigate?.(`/login?next=${encodeURIComponent(`/battles/${battleId}`)}`);
      return;
    }
    handleBattleFailed(battleId, error);
  }
}

/** What a decision saw and the orders as sent: loaded once, when it is first opened (again after a failure). */
export async function loadDecisionDetail(decisionId: number): Promise<void> {
  const { battleId, details } = $battleReview.getValue();
  const held = details[String(decisionId)];
  if (!battleId || held?.status === "loading" || held?.status === "ready") return;
  handleDecisionDetailLoading(decisionId);
  try {
    handleDecisionDetailLoaded(battleId, decisionId, await battlesApiClient.decision(battleId, decisionId));
  } catch (error) {
    handleDecisionDetailFailed(battleId, decisionId, error);
  }
}

/** How many decisions' details "Open all" asks for at once (#458). */
export const DETAIL_LOADS_AT_ONCE = 4;

/**
 * "Open all" (#458): the details of these decisions, a few requests at a time rather than one per decision at once
 * (a battle has hundreds). Those still waiting show as loading; opening another battle stops the rest.
 */
export async function loadDecisionDetails(decisionIds: readonly number[]): Promise<void> {
  const { battleId } = $battleReview.getValue();
  if (!battleId) return;
  const waiting = [...decisionIds];
  const worker = async () => {
    for (let id = waiting.shift(); id !== undefined; id = waiting.shift()) {
      if ($battleReview.getValue().battleId !== battleId) return;
      await loadDecisionDetail(id);
    }
  };
  await Promise.all(Array.from({ length: Math.min(DETAIL_LOADS_AT_ONCE, waiting.length) }, worker));
}
