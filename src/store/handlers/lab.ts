import { batch } from "subjecto";
import { $lab } from "@/store/subjects";
import { agentsErrorMessage } from "@/store/handlers/agents";
import type { PublicNetwork, PublicTraining } from "@/schemas/entities/tnn";
import type { LaneStatus } from "@/lib/armata/lab/pool";
import type { LabRunState } from "@/store/types";

// Handlers apply an outcome to $lab: no I/O, no decisions beyond the mapping itself.

export const labErrorMessage = agentsErrorMessage;

export function handleLabLoading(): void {
  batch(() => {
    const lab = $lab.getValue();
    if (lab.status !== "ready") lab.status = "loading";
    lab.error = null;
  });
}

/** Both lists; the selection stays if its training is still there, else the newest. */
export function handleLabLoaded(trainings: PublicTraining[], networks: PublicNetwork[], serverTraining = true): void {
  batch(() => {
    const lab = $lab.getValue();
    lab.trainings = trainings;
    lab.serverTraining = serverTraining;
    lab.networks = networks;
    lab.status = "ready";
    lab.error = null;
    if (!trainings.some((training) => training.id === lab.selectedId)) lab.selectedId = trainings[0]?.id ?? null;
  });
}

export function handleTrainingsRefreshed(trainings: PublicTraining[]): void {
  batch(() => {
    const lab = $lab.getValue();
    lab.trainings = trainings;
    if (!trainings.some((training) => training.id === lab.selectedId)) lab.selectedId = trainings[0]?.id ?? null;
  });
}

export function handleLabFailed(error: unknown): void {
  batch(() => {
    const lab = $lab.getValue();
    lab.status = lab.status === "ready" ? "ready" : "error";
    lab.error = labErrorMessage(error);
  });
}

export function handleTrainingSelected(id: string | null): void {
  $lab.getValue().selectedId = id;
}

export function handleTrainingFormStarted(): void {
  batch(() => {
    const lab = $lab.getValue();
    lab.creating = true;
    lab.formError = null;
  });
}

export function handleTrainingFormFailed(error: unknown): void {
  batch(() => {
    const lab = $lab.getValue();
    lab.creating = false;
    lab.formError = labErrorMessage(error);
  });
}

/** A created or changed training: replaces its row (or adds it on top), and a new one is selected. */
export function handleTrainingSaved(training: PublicTraining, select = false): void {
  batch(() => {
    const lab = $lab.getValue();
    const index = lab.trainings.findIndex((item) => item.id === training.id);
    if (index >= 0) lab.trainings.splice(index, 1, training);
    else lab.trainings.unshift(training);
    lab.creating = false;
    lab.formError = null;
    if (select) lab.selectedId = training.id;
  });
}

export function handleTrainingRemoved(id: string): void {
  batch(() => {
    const lab = $lab.getValue();
    const index = lab.trainings.findIndex((item) => item.id === id);
    if (index >= 0) lab.trainings.splice(index, 1);
    if (lab.selectedId === id) lab.selectedId = lab.trainings[0]?.id ?? null;
  });
}

export function handleNetworkSaved(network: PublicNetwork): void {
  batch(() => {
    const lab = $lab.getValue();
    const index = lab.networks.findIndex((item) => item.id === network.id);
    if (index >= 0) lab.networks.splice(index, 1, network);
    else lab.networks.unshift(network);
  });
}

export function handleNetworksLoaded(networks: PublicNetwork[]): void {
  $lab.getValue().networks = networks;
}

export function handleNetworkRemoved(id: string): void {
  batch(() => {
    const lab = $lab.getValue();
    const index = lab.networks.findIndex((item) => item.id === id);
    if (index >= 0) lab.networks.splice(index, 1);
    for (const training of lab.trainings) {
      const kept = training.networkIds.indexOf(id);
      if (kept >= 0) training.networkIds.splice(kept, 1);
    }
  });
}

export function handleLabBusy(id: string, busy: boolean): void {
  const lab = $lab.getValue();
  const index = lab.busyIds.indexOf(id);
  if (busy && index < 0) lab.busyIds.push(id);
  if (!busy && index >= 0) lab.busyIds.splice(index, 1);
}

export function handleLabActionFailed(error: unknown): void {
  $lab.getValue().error = labErrorMessage(error);
}

/** A message of our own (not an error from the API) above the lab. */
export function handleLabNotice(message: string): void {
  $lab.getValue().error = message;
}

// --- this tab playing a training (actions/lab-run.ts) -----------------------------------------------------

export function handleLabCores(cores: number, coresToUse: number): void {
  batch(() => {
    const lab = $lab.getValue();
    lab.cores = cores;
    lab.coresToUse = coresToUse;
  });
}

/** The cores this tab trains on, chosen anew (the run under way, if any, follows). */
export function handleCoresToUse(coresToUse: number): void {
  batch(() => {
    const lab = $lab.getValue();
    lab.coresToUse = coresToUse;
    if (lab.run && lab.run.phase !== "ended") lab.run.workers = coresToUse;
  });
}

export function handleRunStarting(trainingId: string, workers: number): void {
  const run: LabRunState = {
    trainingId,
    phase: "starting",
    workers,
    engine: null,
    games: 0,
    lastGameS: null,
    lanes: [],
    message: null,
    failed: false,
  };
  $lab.getValue().run = run;
}

export function handleRunPlaying(engine: string): void {
  batch(() => {
    const run = $lab.getValue().run;
    if (!run) return;
    run.phase = "playing";
    run.engine = engine;
  });
}

export function handleRunGame(seconds: number): void {
  batch(() => {
    const run = $lab.getValue().run;
    if (!run) return;
    run.games += 1;
    run.lastGameS = seconds;
  });
}

/** A core's game moved on (`status` null: its worker closed). Slots in order. */
export function handleRunLane(slot: number, status: LaneStatus | null): void {
  handleRunLanes([[slot, status]]);
}

/** Several cores' news at once (lab-run batches them: one store update, one render). */
export function handleRunLanes(updates: [slot: number, status: LaneStatus | null][]): void {
  const run = $lab.getValue().run;
  if (!run || updates.length === 0) return;
  const lanes = new Map(run.lanes.map((lane) => [lane.slot, { ...lane }]));
  for (const [slot, status] of updates) {
    if (status) lanes.set(slot, { slot, ...status });
    else lanes.delete(slot);
  }
  run.lanes = [...lanes.values()].sort((a, b) => a.slot - b.slot);
}

export function handleRunStopping(): void {
  const run = $lab.getValue().run;
  if (run && run.phase !== "ended") run.phase = "stopping";
}

export function handleRunEnded(message: string | null, failed = false): void {
  batch(() => {
    const run = $lab.getValue().run;
    if (!run) return;
    run.phase = "ended";
    run.message = message;
    run.failed = failed;
    run.lanes = [];
  });
}

/** The ended run's note dismissed. */
export function handleRunCleared(): void {
  const lab = $lab.getValue();
  if (lab.run?.phase === "ended") lab.run = null;
}
