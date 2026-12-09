import { batch } from "subjecto";
import { $armory } from "@/store/subjects";
import { agentsErrorMessage } from "@/store/handlers/agents";
import type { ArmoryFilter } from "@/lib/armata/armory";
import type { ArmoryUnit } from "@/schemas/api/armory";

// $armory: the Armory page (#733). No I/O here.

export function handleArmoryLoading(): void {
  batch(() => {
    const state = $armory.getValue();
    state.status = "loading";
    state.error = null;
  });
}

export function handleArmoryLoaded(units: ArmoryUnit[]): void {
  batch(() => {
    const state = $armory.getValue();
    state.units = units;
    state.status = "ready";
    state.error = null;
  });
}

export function handleArmoryFailed(error: unknown): void {
  batch(() => {
    const state = $armory.getValue();
    state.status = "error";
    state.error = agentsErrorMessage(error);
  });
}

export function handleArmoryFilter(change: Partial<ArmoryFilter>): void {
  batch(() => {
    const state = $armory.getValue();
    state.filter = { ...state.filter, ...change };
  });
}

export function handleArmoryOpen(key: string | null): void {
  $armory.getValue().open = key;
}
