import type { BattleResult, RewardWeights } from "./sim";
import type { BattleJob, GenerationStats, LiteConfig, SavedSlot } from "./trainer";

/**
 * #469, what the /lite page and its workers say to each other. Nothing of the training runs on the page's thread:
 * - the lead worker (`lead.worker.ts`) holds the networks, plans each generation, updates the networks, and tells
 *   the page each generation's numbers (and the networks now and then);
 * - the battle workers (`battle.worker.ts`, one per core) play the battles the lead hands them, over a
 *   MessageChannel port each, straight to the lead (the page only connects them).
 */

/** A MessagePort, as the lead and the battle workers use it (tests: an in-process stand-in). */
export interface PortLike {
  postMessage(message: unknown, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent) => void) | null;
  close(): void;
}

export type ToLead =
  /**
   * (re)start from these networks (`slots`), or from its own reshaped to `config` (`keep`), or fresh (neither).
   * `epoch` counts the starts: everything the lead says after carries it, so the page drops news of networks gone.
   */
  | { type: "init"; epoch: number; config: LiteConfig; rewards: RewardWeights; slots: SavedSlot[] | null; keep: boolean; generation: number; seed: number }
  /** the battle workers' ports (all of them: those before are dropped, their battles under way handed to these) */
  | { type: "helpers"; ports: PortLike[] }
  /** play `generations` more, then pause by itself (null: until paused) */
  | { type: "run"; generations: number | null }
  | { type: "pause" }
  /** settings that keep the networks' shape, and reward weights: from the next generation */
  | { type: "tune"; config: LiteConfig; rewards: RewardWeights }
  /** send the networks as they are now (the answer carries `request`) */
  | { type: "networks"; request: number }
  /** #470: play the battles on the GPU (WebGPU, `gpu/engine.ts`) or on the battle workers */
  | { type: "engine"; engine: LiteEngine }
  /** who red is in the evaluation: its rules (null), blue's networks as they are ("mirror"), or kept ones (a save's) */
  | { type: "against"; against: SavedSlot[] | "mirror" | null };

/** Where the battles are played: the GPU, or the battle workers (one per core). */
export type LiteEngine = "gpu" | "cpu";

export type FromLead = { epoch: number } & (
  | { type: "generation"; stats: GenerationStats }
  /** now and then while running, after each start, and when asked (`request`) */
  | { type: "networks"; slots: SavedSlot[]; generation: number; request?: number }
  /** it stopped (`finished`: it played the generations it was asked for), with the networks as they are */
  | { type: "paused"; finished: boolean; generation: number; slots: SavedSlot[] }
  | { type: "error"; message: string }
  /** where the battles are played now (`label`: the GPU's name), and why not on the GPU when it was asked for */
  | { type: "engine"; engine: LiteEngine; label: string | null; problem: string | null }
);

export type ToBattleWorker =
  | { type: "play"; id: number; config: LiteConfig; rewards: RewardWeights; jobs: BattleJob[] }
  /** the lead's end of a channel: the battles come (and go back) through it */
  | { type: "port"; port: PortLike };

export type FromBattleWorker = { type: "played"; id: number; results: BattleResult[] } | { type: "error"; id: number; message: string };
