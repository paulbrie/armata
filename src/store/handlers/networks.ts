import { batch } from "subjecto";
import { $networks } from "@/store/subjects";
import { agentsErrorMessage } from "@/store/handlers/agents";
import type { ExposedNetwork, PublicNetwork } from "@/schemas/entities/tnn";

// $networks: the public /networks page (#416). No I/O here.

export function handleExposedLoading(): void {
  batch(() => {
    const state = $networks.getValue();
    state.status = "loading";
    state.error = null;
  });
}

export function handleExposedLoaded(list: ExposedNetwork[]): void {
  batch(() => {
    const state = $networks.getValue();
    state.exposed = list;
    state.status = "ready";
  });
}

export function handleMineLoading(): void {
  $networks.getValue().mineStatus = "loading";
}

export function handleMineLoaded(list: PublicNetwork[]): void {
  batch(() => {
    const state = $networks.getValue();
    state.mine = list;
    state.mineStatus = "ready";
  });
}

/** Signed out: nothing of yours to pick from. */
export function handleMineCleared(): void {
  batch(() => {
    const state = $networks.getValue();
    state.mine = [];
    state.mineStatus = "idle";
  });
}

export function handleNetworksFailed(error: unknown): void {
  batch(() => {
    const state = $networks.getValue();
    if (state.status === "loading") state.status = "error";
    if (state.mineStatus === "loading") state.mineStatus = "error";
    state.error = agentsErrorMessage(error);
  });
}

/** One of yours, exposed or taken off. */
export function handleNetworkExposed(network: PublicNetwork): void {
  batch(() => {
    const state = $networks.getValue();
    const index = state.mine.findIndex((item) => item.id === network.id);
    if (index >= 0) state.mine[index] = network;
    state.error = null;
  });
}

export function handleNetworkBusy(id: string, busy: boolean): void {
  const state = $networks.getValue();
  const index = state.busyIds.indexOf(id);
  if (busy && index < 0) state.busyIds.push(id);
  if (!busy && index >= 0) state.busyIds.splice(index, 1);
}
