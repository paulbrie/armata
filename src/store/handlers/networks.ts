import { batch } from "subjecto";
import { $networks } from "@/store/subjects";
import { agentsErrorMessage } from "@/store/handlers/agents";
import type { ExposedNetwork, PublicNetwork } from "@/schemas/entities/tnn";
import type { ExposedLiteNetwork, LiteNetworkSummary } from "@/schemas/api/lite";
import type { ModuleSources } from "@/schemas/api/module-sources";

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
    state.mineGroups = [];
    state.mineGroupsStatus = "idle";
  });
}

export function handleNetworksFailed(error: unknown): void {
  batch(() => {
    const state = $networks.getValue();
    if (state.status === "loading") state.status = "error";
    if (state.mineStatus === "loading") state.mineStatus = "error";
    if (state.groupsStatus === "loading") state.groupsStatus = "error";
    if (state.mineGroupsStatus === "loading") state.mineGroupsStatus = "error";
    if (state.moduleStatus === "loading") state.moduleStatus = "error";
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

// —— battlegroups (/training's saves: a commander's network and one per kind) ——

export function handleGroupsLoading(): void {
  batch(() => {
    const state = $networks.getValue();
    state.groupsStatus = "loading";
    state.error = null;
  });
}

export function handleGroupsLoaded(list: ExposedLiteNetwork[]): void {
  batch(() => {
    const state = $networks.getValue();
    state.groups = list;
    state.groupsStatus = "ready";
  });
}

export function handleMineGroupsLoading(): void {
  $networks.getValue().mineGroupsStatus = "loading";
}

export function handleMineGroupsLoaded(list: LiteNetworkSummary[]): void {
  batch(() => {
    const state = $networks.getValue();
    state.mineGroups = list;
    state.mineGroupsStatus = "ready";
  });
}

/** One of yours, shown or taken off. */
export function handleGroupExposed(network: LiteNetworkSummary): void {
  batch(() => {
    const state = $networks.getValue();
    const index = state.mineGroups.findIndex((item) => item.id === network.id);
    if (index >= 0) state.mineGroups[index] = network;
    state.error = null;
  });
}

// —— the player module's source files (#932) ——

export function handleModuleLoading(): void {
  batch(() => {
    const state = $networks.getValue();
    state.moduleStatus = "loading";
    state.error = null;
  });
}

export function handleModuleLoaded(sources: ModuleSources): void {
  batch(() => {
    const state = $networks.getValue();
    state.moduleSources = sources;
    state.moduleStatus = "ready";
  });
}

export function handleModuleFile(path: string): void {
  $networks.getValue().moduleFile = path;
}
