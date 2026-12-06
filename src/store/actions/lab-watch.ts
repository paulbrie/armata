import type { HoldRule } from "@/lib/armata/tnn/hold";
import type { PlayOptions } from "@/lib/armata/tnn/policy";
import { mapKey } from "@/lib/armata/sim/maps";
import type { WorkerLike } from "@/lib/armata/lab/pool";
import type { FromWorker } from "@/lib/armata/lab/protocol";
import { ApiError } from "@/services/client/base-api-client";
import { labErrorMessage } from "@/store/handlers/lab";
import {
  handleWatchClosed,
  handleWatchFailed,
  handleWatchFrames,
  handleWatchKills,
  handleWatchResult,
  handleWatchScene,
  handleWatchStarting,
  handleWatchStopped,
} from "@/store/handlers/watch";
import { forgetGameFiles, labEngineFiles, mapOf, spawnLabWorker } from "@/store/actions/lab-run";

/**
 * /lab's battle movie (#411): one game of a kept network against the built-in AI, played in a Web Worker on
 * Armata's engine exactly as a training plays it (same map, same decisions, same game length), with every unit
 * of both sides recorded each `frameEveryS` seconds of battle. The frames reach $watch while it plays, so the
 * movie starts before the game ends. One game at a time: a new one (or `stopWatching`) ends the last.
 */

export interface WatchRequest {
  title: string;
  seed: string;
  weights: number[];
  hidden: number;
  decideEveryS: number;
  maxS: number;
  /** the built-in AI's level (absent: easy) */
  difficulty?: string;
  /** the network's version (absent: the current one) */
  version?: number;
  /** a what-if rule on top of the network (tnn/hold.ts) */
  hold?: HoldRule;
  /** what-ifs on how the army is placed (tnn/policy.ts) */
  play?: PlayOptions;
  /** a hand-written strategy played instead (lib/armata/playbook) */
  playbook?: Record<string, unknown>;
  /** seconds of battle between two frames (default 1) */
  frameEveryS?: number;
}

let worker: WorkerLike | null = null;
let watchId = 0;

function endWorker(): void {
  worker?.terminate();
  worker = null;
}

/** Plays and records the game; resolves when it is over (finished, failed or replaced). */
export async function watchGame(request: WatchRequest): Promise<void> {
  endWorker();
  const id = ++watchId;
  const frameEveryS = request.frameEveryS ?? 1;
  handleWatchStarting(request.title, frameEveryS);
  const current = () => id === watchId;
  try {
    const [files, map] = await Promise.all([labEngineFiles(), mapOf(request.seed, request.difficulty)]);
    if (!current()) return;
    const spawned = spawnLabWorker();
    worker = spawned;
    await new Promise<void>((resolve, reject) => {
      spawned.onmessage = (event: MessageEvent<FromWorker>) => {
        if (!current()) return;
        try {
          receive(event.data);
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      };
      const receive = (message: FromWorker) => {
        if (message.type === "ready") {
          spawned.postMessage({
            type: "watch",
            id,
            job: {
              seed: request.seed,
              weights: [...request.weights],
              hidden: request.hidden,
              decideEveryS: request.decideEveryS,
              maxS: request.maxS,
              difficulty: request.difficulty,
              version: request.version,
              hold: request.hold,
              play: request.play,
              playbook: request.playbook,
            },
            map,
            mapKey: `${mapKey({ map: { seed: request.seed }, difficulty: request.difficulty })}-${map.side}`,
            frameEveryS,
          });
        } else if (message.type === "scene") handleWatchScene(message.scene);
        else if (message.type === "frames") handleWatchFrames(message.frames);
        else if (message.type === "kills") handleWatchKills(message.kills);
        else if (message.type === "result") {
          handleWatchResult(message.result);
          resolve();
        } else if (message.type === "error") reject(new Error(message.message));
      };
      spawned.onerror = (event) => {
        event.preventDefault?.();
        reject(new Error(`The lab's game worker failed: ${event.message || "it could not start"}`));
      };
      spawned.postMessage({ type: "init", engine: files });
    });
  } catch (error) {
    forgetGameFiles();
    if (current()) handleWatchFailed(error instanceof ApiError || !(error instanceof Error) ? labErrorMessage(error) : error.message);
  } finally {
    if (current()) endWorker();
  }
}

/** Cuts the game being played (what was played stays to watch). */
export function stopWatching(): void {
  watchId++;
  endWorker();
  handleWatchStopped();
}

/** Closes the movie. */
export function closeWatch(): void {
  watchId++;
  endWorker();
  handleWatchClosed();
}
