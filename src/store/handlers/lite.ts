import { batch } from "subjecto";
import { $lite } from "@/store/subjects";
import { LITE_HISTORY, type LiteSave } from "@/schemas/entities/lite";
import type { RewardWeights } from "@/lib/lite/sim";
import type { GenerationStats, LiteConfig } from "@/lib/lite/trainer";
import type { LiteState, LiteWatchState } from "@/store/types";

// $lite: the /lite page (#469). No I/O here.

/** A saved state back (this browser's, or a file's). */
export function handleLiteRestored(save: Pick<LiteSave, "config" | "rewards" | "generation" | "history">, notice: string | null): void {
  batch(() => {
    const state = $lite.getValue();
    state.config = save.config;
    state.rewards = save.rewards;
    state.generation = save.generation;
    state.history = save.history.slice(-LITE_HISTORY);
    state.watch.duration = save.config.duration;
    state.notice = notice;
    state.error = null;
  });
}

export function handleLiteTraining(training: LiteState["training"]): void {
  batch(() => {
    const state = $lite.getValue();
    state.training = training;
    if (training === "running") state.error = null;
  });
}

export function handleLiteGeneration(stats: GenerationStats): void {
  batch(() => {
    const state = $lite.getValue();
    state.generation = stats.generation;
    state.history.push(stats);
    if (state.history.length > LITE_HISTORY) state.history.splice(0, state.history.length - LITE_HISTORY);
  });
}

export function handleLiteSettings(config: LiteConfig, rewards: RewardWeights): void {
  batch(() => {
    const state = $lite.getValue();
    state.config = config;
    state.rewards = rewards;
    state.watch.duration = config.duration;
    state.error = null;
  });
}

/** Fresh networks: the chart starts again. */
export function handleLiteReset(notice: string): void {
  batch(() => {
    const state = $lite.getValue();
    state.generation = 0;
    state.history = [];
    state.notice = notice;
    state.error = null;
  });
}

export function handleLiteSaved(at: number): void {
  $lite.getValue().savedAt = at;
}

export function handleLiteNotice(notice: string | null): void {
  $lite.getValue().notice = notice;
}

export function handleLiteFailed(message: string): void {
  batch(() => {
    const state = $lite.getValue();
    state.error = message;
    state.training = state.training === "running" ? "paused" : state.training;
  });
}

export function handleLiteWatch(patch: Partial<LiteWatchState>): void {
  batch(() => {
    Object.assign($lite.getValue().watch, patch);
  });
}
