import { $lab } from "@/store/subjects";
import {
  handleLabActionFailed,
  handleLabBusy,
  handleLabFailed,
  handleLabLoaded,
  handleLabLoading,
  handleNetworkRemoved,
  handleNetworkSaved,
  handleNetworksLoaded,
  handleTrainingFormFailed,
  handleTrainingFormStarted,
  handleTrainingRemoved,
  handleTrainingSaved,
  handleTrainingSelected,
  handleTrainingsRefreshed,
} from "@/store/handlers/lab";
import { networksApiClient, trainingsApiClient } from "@/services/client/tnn-api-client";
import { ApiError } from "@/services/client/base-api-client";
import type { Navigate } from "@/store/actions/auth";
import type { CreateTrainingRequest } from "@/schemas/api/tnn";
import type { TrainingRunner, TrainingStatus } from "@/schemas/entities/tnn";

/** How often the lab asks for the trainings' progress while one is queued or running. */
export const LAB_POLL_MS = 3000;
const ACTIVE: TrainingStatus[] = ["queued", "running", "stopping"];

let pollTimer: ReturnType<typeof setTimeout> | null = null;
let polling = false;
let inFlight = false;

/** Loads the trainings and the networks into $lab. `next`: the page to come back to after signing in again. */
export async function loadLab(options: { navigate?: Navigate; next?: string } = {}): Promise<void> {
  if (inFlight) return;
  inFlight = true;
  handleLabLoading();
  try {
    const [{ trainings, serverTraining }, { networks }] = await Promise.all([trainingsApiClient.list(), networksApiClient.list()]);
    handleLabLoaded(trainings, networks, serverTraining);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      stopLab();
      options.navigate?.(`/login?next=${encodeURIComponent(options.next ?? "/lab")}`);
      return;
    }
    handleLabFailed(error);
  } finally {
    inFlight = false;
  }
}

/** Only the kept networks (the agents page's network picker). */
export async function loadNetworks(): Promise<void> {
  try {
    const { networks } = await networksApiClient.list();
    handleNetworksLoaded(networks);
  } catch (error) {
    handleLabActionFailed(error);
  }
}

/** The trainings again (their charts grow a line a generation): only while one is under way. */
export async function refreshTrainings(): Promise<void> {
  if (inFlight || !$lab.getValue().trainings.some((training) => ACTIVE.includes(training.status))) return;
  inFlight = true;
  try {
    handleTrainingsRefreshed((await trainingsApiClient.list()).trainings);
  } catch (error) {
    handleLabFailed(error);
  } finally {
    inFlight = false;
  }
}

function schedule(): void {
  if (!polling) return;
  pollTimer = setTimeout(async () => {
    if (typeof document === "undefined" || document.visibilityState === "visible") await refreshTrainings();
    schedule();
  }, LAB_POLL_MS);
}

/** Opens /lab: loads it, then follows the trainings under way until `stopLab()`. Browser only. */
export async function startLab(options: { navigate?: Navigate; next?: string } = {}): Promise<void> {
  stopLab();
  polling = true;
  await loadLab(options);
  schedule();
}

export function stopLab(): void {
  polling = false;
  if (pollTimer) clearTimeout(pollTimer);
  pollTimer = null;
}

export function selectTraining(id: string | null): void {
  handleTrainingSelected(id);
}

/**
 * Queues a training (the trainer picks it up, or a browser: `trainHere`). Resolves to its id, or null when it
 * didn't work (the form resets on success).
 */
export async function startTraining(input: CreateTrainingRequest): Promise<string | null> {
  if ($lab.getValue().creating) return null;
  handleTrainingFormStarted();
  try {
    const { training } = await trainingsApiClient.create(input);
    handleTrainingSaved(training, true);
    return training.id;
  } catch (error) {
    handleTrainingFormFailed(error);
    return null;
  }
}

async function withBusy<T>(id: string, run: () => Promise<T>): Promise<T | null> {
  if ($lab.getValue().busyIds.includes(id)) return null;
  handleLabBusy(id, true);
  try {
    return await run();
  } catch (error) {
    handleLabActionFailed(error);
    return null;
  } finally {
    handleLabBusy(id, false);
  }
}

export function stopTraining(id: string): Promise<void> {
  return withBusy(id, async () => {
    handleTrainingSaved((await trainingsApiClient.act(id, { action: "stop" })).training);
  }).then(() => undefined);
}

/**
 * Carries a stopped or finished training on (`generations` more, or to its limit / 10 more), where it ran or
 * on `runner`. Resolves to whether it worked.
 */
export async function resumeTraining(id: string, generations?: number, runner?: TrainingRunner): Promise<boolean> {
  const done = await withBusy(id, async () => {
    handleTrainingSaved((await trainingsApiClient.act(id, { action: "resume", generations, runner })).training);
    return true;
  });
  return done === true;
}

/** Keeps the training's best network under a name. Resolves to whether it worked. */
export async function keepNetwork(trainingId: string, name: string): Promise<boolean> {
  const done = await withBusy(trainingId, async () => {
    const { training, network } = await trainingsApiClient.act(trainingId, { action: "keep", name });
    handleTrainingSaved(training);
    if (network) handleNetworkSaved(network);
    return true;
  });
  return done === true;
}

export function removeTraining(id: string): Promise<void> {
  return withBusy(id, async () => {
    await trainingsApiClient.remove(id);
    handleTrainingRemoved(id);
  }).then(() => undefined);
}

export function renameNetwork(id: string, name: string): Promise<void> {
  return withBusy(id, async () => {
    handleNetworkSaved((await networksApiClient.rename(id, { name })).network);
  }).then(() => undefined);
}

export function removeNetwork(id: string): Promise<void> {
  return withBusy(id, async () => {
    await networksApiClient.remove(id);
    handleNetworkRemoved(id);
  }).then(() => undefined);
}
