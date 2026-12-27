import type { RewardWeights } from "./sim";
import type { GenerationStats, LiteConfig, PoolSave, SavedBest, SavedSlot } from "./trainer";

/**
 * #469, what the /lite page and its workers say to each other. Nothing of the training runs on the page's thread:
 * - the lead worker (`lead.worker.ts`) holds the networks, plans each generation, updates the networks, and tells
 *   the page each generation's numbers (and the networks now and then);
 * - the battle workers (#733: `armata/battle-worker.ts`, one per core, Armata's engine) play the battles the lead
 *   hands them, over a MessageChannel port each, straight to the lead (the page only connects them).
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
   * `best`: the best networks so far, as the save kept them (an evaluation must beat them; none: the next one is best).
   */
  | { type: "init"; epoch: number; config: LiteConfig; rewards: RewardWeights; slots: SavedSlot[] | null; keep: boolean; generation: number; seed: number; best?: SavedBest | null }
  /** the battle workers' ports (all of them: those before are dropped, their battles under way handed to these) */
  | { type: "helpers"; ports: PortLike[] }
  /** play `generations` more, then pause by itself (null: until paused) */
  | { type: "run"; generations: number | null }
  | { type: "pause" }
  /** settings that keep the networks' shape, and reward weights: from the next generation */
  | { type: "tune"; config: LiteConfig; rewards: RewardWeights }
  /** send the networks as they are now (the answer carries `request`) */
  | { type: "networks"; request: number }
  /** who red is in the evaluation: its rules (null), blue's networks as they are ("mirror"), kept ones (a save's), or #772 the Sentinel script */
  | { type: "against"; against: SavedSlot[] | "mirror" | "sentinel" | "pool" | null }
  /** a pool's networks kept on the server (`save:<id>` entries), as loaded by the page: they play once they're here */
  | { type: "pool"; saves: (PoolSave & { entry: string })[] };

/** #733, a battle worker (a core) as the lead sees it: the battle it plays now, and how far it's got. */
export interface CoreStatus {
  /** the map it plays (null: waiting for a battle) */
  mapSeed: number | null;
  /** seconds of fighting so far, of `duration` */
  fightingS: number;
  duration: number;
  /** battles it has played of this generation's (training and evaluation) */
  played: number;
}

/** #733, where the generation under way is: its training battles, then its evaluation; each core's battle. */
export interface GenerationProgress {
  generation: number;
  phase: "training" | "evaluation";
  /** battles of this phase played, of `total` */
  done: number;
  total: number;
  cores: CoreStatus[];
}

export type FromLead = { epoch: number } & (
  | { type: "generation"; stats: GenerationStats }
  /** #733, while a generation is played: where it is (at most every `PROGRESS_EVERY_MS`) */
  | { type: "progress"; progress: GenerationProgress }
  /** now and then while running, after each start, and when asked (`request`) */
  | { type: "networks"; slots: SavedSlot[]; generation: number; request?: number }
  /** it stopped (`finished`: it played the generations it was asked for), with the networks as they are */
  | { type: "paused"; finished: boolean; generation: number; slots: SavedSlot[] }
  /** an evaluation beat the best so far: these networks are the best now (the page keeps them at once) */
  | { type: "best"; best: SavedBest }
  | { type: "error"; message: string }
);
