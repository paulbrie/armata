import { homeLiteApiClient, type HomeLiteApiClient } from "@/services/client/lite-networks-api-client";
import { handleHomeFailed, handleHomeLoaded, handleHomeLoading } from "@/store/handlers/home";
import { $home } from "@/store/subjects";
import type { LiteSave } from "@/schemas/entities/lite";

/**
 * #667, the home page's battle: the save an admin shows there, read once per page. Its networks stay out of the
 * store (thousands of weights, read by the simulator, never rendered): `homeSave()` gives them.
 */

export interface HomeDeps {
  api: () => Pick<HomeLiteApiClient, "home">;
}

const defaults: HomeDeps = { api: () => homeLiteApiClient };
let deps: HomeDeps = defaults;
let save: LiteSave | null = null;

/** Tests: fakes in place of the API (nothing given: the real ones back). */
export function setHomeDeps(next: Partial<HomeDeps> | null): void {
  deps = next ? { ...defaults, ...next } : defaults;
  save = null;
}

/** The save the home page plays, once read (null: none, or not read yet). */
export const homeSave = (): LiteSave | null => save;

/** Reads the save the home page plays (once; a failure leaves the battle on plain rules). */
export async function loadHomeNetworks(): Promise<void> {
  if ($home.getValue().status !== "idle") return;
  handleHomeLoading();
  try {
    const home = await deps.api().home();
    save = home.network && home.save ? home.save : null;
    handleHomeLoaded(save ? home.network : null);
  } catch {
    save = null;
    handleHomeFailed();
  }
}
