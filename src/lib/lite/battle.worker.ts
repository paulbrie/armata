import type { FromBattleWorker, PortLike, ToBattleWorker } from "./protocol";
import { playJob } from "./trainer";

/**
 * #469, one of the /lite page's battle workers (one per core it trains on): plays the battles it's handed, in order,
 * and answers with their results. They come from the lead worker through the port the page gave it (or, for a test,
 * straight). It keeps nothing between two batches.
 */

const scope = self as unknown as { onmessage: ((event: MessageEvent<ToBattleWorker>) => void) | null; postMessage: (message: FromBattleWorker) => void };

function play(message: ToBattleWorker, answer: (reply: FromBattleWorker) => void) {
  if (message.type !== "play") return;
  const { id, config, rewards, jobs } = message;
  try {
    answer({ type: "played", id, results: jobs.map((job) => playJob(config, rewards, job)) });
  } catch (error) {
    answer({ type: "error", id, message: error instanceof Error ? error.message : String(error) });
  }
}

scope.onmessage = (event) => {
  const message = event.data;
  if (message.type === "port") {
    const port: PortLike = message.port;
    port.onmessage = (portEvent) => play(portEvent.data as ToBattleWorker, (reply) => port.postMessage(reply));
    return;
  }
  play(message, (reply) => scope.postMessage(reply));
};
