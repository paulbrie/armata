import { batch } from "subjecto";
import { $lite } from "@/store/subjects";
import { LITE_HISTORY, type LiteSave } from "@/schemas/entities/lite";
import type { LiteNetworkSummary } from "@/schemas/api/lite";
import type { RewardWeights } from "@/lib/lite/sim";
import type { GenerationStats, LiteConfig } from "@/lib/lite/trainer";
import type { LiteAgainst, LitePanelId, LitePanelPlace, LiteState, LiteWatchState } from "@/store/types";

// $lite: the /lite page (#469). No I/O here.

/** A saved state back (this browser's, or a file's). */
export function handleLiteRestored(save: Pick<LiteSave, "config" | "rewards" | "generation" | "history">, notice: string | null): void {
  batch(() => {
    const state = $lite.getValue();
    const shown = state.selected;
    const before = Object.values(state.config.blue).reduce((sum, count) => sum + count, 0);
    state.config = save.config;
    state.rewards = save.rewards;
    state.generation = save.generation;
    state.history = save.history.slice(-LITE_HISTORY);
    state.watch.duration = save.config.duration;
    // the commander or a reinforcement network shown (the slots after the units') stays shown, a unit gone isn't
    const units = Object.values(save.config.blue).reduce((sum, count) => sum + count, 0);
    state.selected = shown >= before ? units + (shown - before) : shown >= units ? 0 : shown;
    state.notice = notice;
    state.error = null;
  });
}

/** `runUntil`: the generation a run pauses at by itself (null: until paused; any other state clears it). */
export function handleLiteTraining(training: LiteState["training"], runUntil: number | null = null): void {
  batch(() => {
    const state = $lite.getValue();
    state.training = training;
    state.runUntil = training === "running" ? runUntil : null;
    if (training === "running") state.error = null;
  });
}

export function handleLiteRunFor(generations: number): void {
  $lite.getValue().runFor = generations;
}

/** The generations that came in since the last time (a few at once: the page redraws once for them). */
export function handleLiteGenerations(list: GenerationStats[]): void {
  if (list.length === 0) return;
  batch(() => {
    const state = $lite.getValue();
    state.generation = list.at(-1)!.generation;
    state.history.push(...list);
    if (state.history.length > LITE_HISTORY) state.history.splice(0, state.history.length - LITE_HISTORY);
  });
}

export function handleLiteSettings(config: LiteConfig, rewards: RewardWeights): void {
  batch(() => {
    const state = $lite.getValue();
    const before = Object.values(state.config.blue).reduce((sum, count) => sum + count, 0);
    state.config = config;
    state.rewards = rewards;
    state.watch.duration = config.duration;
    // a smaller roster: the unit shown may be gone; the commander or a reinforcement network shown (the slots after
    // the units') stays shown
    const units = Object.values(config.blue).reduce((sum, count) => sum + count, 0);
    if (state.selected >= before) state.selected = units + (state.selected - before);
    else if (state.selected >= units) state.selected = 0;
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
    state.runUntil = null;
  });
}

export function handleLiteWatch(patch: Partial<LiteWatchState>): void {
  batch(() => {
    Object.assign($lite.getValue().watch, patch);
  });
}

/** #474: the server's saves as read (or as they are after a save or a delete), and what's under way */
export function handleLiteServerSaves(patch: { serverSaves?: LiteNetworkSummary[]; serverBusy: LiteState["serverBusy"] }): void {
  batch(() => {
    const state = $lite.getValue();
    if (patch.serverSaves) state.serverSaves = patch.serverSaves;
    state.serverBusy = patch.serverBusy;
  });
}

export function handleLiteAgainst(patch: Partial<LiteAgainst>): void {
  batch(() => {
    const state = $lite.getValue();
    state.against = { ...state.against, ...patch };
  });
}

export function handleLiteSelected(slot: number): void {
  $lite.getValue().selected = slot;
}

export function handleLiteCores(cores: number, coresMax: number): void {
  batch(() => {
    const state = $lite.getValue();
    state.cores = cores;
    state.coresMax = coresMax;
  });
}

/** #470: where the battles are played (what's given is changed, the rest kept). */
export function handleLiteEngine(patch: Partial<Pick<LiteState, "engine" | "engineActive" | "engineLabel" | "engineNote" | "gpuAvailable">>): void {
  batch(() => {
    const state = $lite.getValue();
    if (patch.engine !== undefined) state.engine = patch.engine;
    if (patch.engineActive !== undefined) state.engineActive = patch.engineActive;
    if (patch.engineLabel !== undefined) state.engineLabel = patch.engineLabel;
    if (patch.engineNote !== undefined) state.engineNote = patch.engineNote;
    if (patch.gpuAvailable !== undefined) state.gpuAvailable = patch.gpuAvailable;
  });
}

/** The whole layout (this browser's, read back). */
export function handleLiteLayout(layout: LiteState["layout"]): void {
  $lite.getValue().layout = layout;
}

/** One card's place (null: docked). */
export function handleLitePanel(id: LitePanelId, place: LitePanelPlace | null): void {
  const state = $lite.getValue();
  const layout = { ...state.layout };
  if (place) layout[id] = place;
  else delete layout[id];
  state.layout = layout;
}
