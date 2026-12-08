import type { FromBattleWorker, ToBattleWorker } from "./protocol";
import { playJob } from "./trainer";

/**
 * #469, one of the /lite page's battle workers (one per core it trains on): plays the battles it's handed, in
 * order, and answers with their results. It keeps nothing between two messages.
 */

const scope = self as unknown as { onmessage: ((event: MessageEvent<ToBattleWorker>) => void) | null; postMessage: (message: FromBattleWorker) => void };

scope.onmessage = (event) => {
  const { id, config, rewards, jobs } = event.data;
  try {
    scope.postMessage({ type: "played", id, results: jobs.map((job) => playJob(config, rewards, job)) });
  } catch (error) {
    scope.postMessage({ type: "error", id, message: error instanceof Error ? error.message : String(error) });
  }
};
