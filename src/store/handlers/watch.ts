import { $watch, initialWatchState } from "@/store/subjects";
import type { BattleFrame, BattleKill, BattleScene } from "@/lib/armata/sim/frames";
import type { EpisodeResult } from "@/lib/armata/sim/episode";
import type { WatchState } from "@/store/types";

// Handlers apply an outcome to $watch (a plain Subject: each change is a new value). No I/O.

const update = (patch: Partial<WatchState>) => $watch.next({ ...$watch.getValue(), ...patch });

export function handleWatchStarting(title: string, frameEveryS: number): void {
  $watch.next({ ...initialWatchState(), title, frameEveryS, phase: "starting" });
}

export function handleWatchScene(scene: BattleScene): void {
  update({ scene, phase: "playing" });
}

/** Frames arrive in batches while the game is played: appended in order. */
export function handleWatchFrames(frames: BattleFrame[]): void {
  if (!frames.length) return;
  const state = $watch.getValue();
  const kills = frames.flatMap((frame) => frame.kills ?? []);
  update({ frames: [...state.frames, ...frames], ...(kills.length ? { kills: [...state.kills, ...kills] } : {}) });
}

/** The kills the final report adds (after the last frame). */
export function handleWatchKills(kills: BattleKill[]): void {
  if (!kills.length) return;
  update({ kills: [...$watch.getValue().kills, ...kills] });
}

export function handleWatchResult(result: EpisodeResult): void {
  update({ result, phase: "done", message: null });
}

export function handleWatchFailed(message: string): void {
  update({ phase: "failed", message });
}

/** Stopped while it played: what was played stays to watch. */
export function handleWatchStopped(): void {
  const watch = $watch.getValue();
  if (watch.phase === "starting" || watch.phase === "playing") update({ phase: watch.frames.length ? "done" : "idle", message: "Stopped" });
}

export function handleWatchClosed(): void {
  $watch.next(initialWatchState());
}
