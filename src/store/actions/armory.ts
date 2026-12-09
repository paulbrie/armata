import { $armory } from "@/store/subjects";
import { handleArmoryFailed, handleArmoryFilter, handleArmoryLoaded, handleArmoryLoading, handleArmoryOpen } from "@/store/handlers/armory";
import { armoryApiClient } from "@/services/client/armory-api-client";
import type { ArmoryFilter, ArmorySort } from "@/lib/armata/armory";

/** Loads Armata's catalogue once (again after a failure). */
export async function loadArmory(): Promise<void> {
  const { status } = $armory.getValue();
  if (status === "loading" || status === "ready") return;
  handleArmoryLoading();
  try {
    const { units } = await armoryApiClient.load();
    handleArmoryLoaded(units);
  } catch (error) {
    handleArmoryFailed(error);
  }
}

export function setArmoryFilter(change: Partial<Omit<ArmoryFilter, "sort" | "descending">>): void {
  handleArmoryFilter(change);
}

/** Sorts by a column; the same column again flips the order. Figures sort largest first, names A to Z. */
export function sortArmory(sort: ArmorySort): void {
  const { filter } = $armory.getValue();
  handleArmoryFilter(filter.sort === sort ? { descending: !filter.descending } : { sort, descending: sort !== "name" && sort !== "cost" });
}

/** Opens a unit's details, or closes them when they're open. */
export function toggleArmoryUnit(key: string): void {
  handleArmoryOpen($armory.getValue().open === key ? null : key);
}
