import { batch } from "subjecto";
import { $home } from "@/store/subjects";
import type { HomeRecord, HomeState } from "@/store/types";

// $home (#667, #669): the home page's battle, the saves it picks its sides from, the visitor's choices. No I/O here.

export function handleHomeLoading(): void {
  $home.getValue().status = "loading";
}

export function handleHomeLoaded(networks: HomeState["networks"]): void {
  batch(() => {
    const state = $home.getValue();
    state.networks = networks;
    state.status = "ready";
  });
}

/** Every training battle played, as the server counts them (the hero's). */
export function handleHomeTrainingBattles(total: number): void {
  $home.getValue().trainingBattles = total;
}

export function handleHomeFailed(): void {
  batch(() => {
    const state = $home.getValue();
    state.networks = [];
    state.status = "failed";
  });
}

export function handleHomePick(pick: HomeState["pick"]): void {
  $home.getValue().pick = pick;
}

/** #733: the signed-in visitor's own saves it can play. */
export function handleHomeOwn(own: HomeState["own"]): void {
  $home.getValue().own = own;
}

export function handleHomeMapSize(size: HomeState["mapSize"]): void {
  $home.getValue().mapSize = size;
}

export function handleHomeFreshMaps(on: boolean): void {
  $home.getValue().freshMaps = on;
}

/** #945: West plays the visitor's rule sets (or not), and which there are. */
export function handleHomeMyRules(patch: Partial<Pick<HomeState, "myRules" | "myRuleSets">>): void {
  const state = $home.getValue();
  if (patch.myRules !== undefined) state.myRules = patch.myRules;
  if (patch.myRuleSets !== undefined) state.myRuleSets = patch.myRuleSets;
}

/** #945: the tally of battles watched to the end. */
export function handleHomeRecord(record: HomeRecord): void {
  $home.getValue().record = record;
}

/** #733: the battle on screen, as far as it's got. */
export function handleHomeBattle(patch: Partial<HomeState["battle"]>): void {
  batch(() => {
    const battle = $home.getValue().battle;
    for (const [key, value] of Object.entries(patch)) (battle as unknown as Record<string, unknown>)[key] = value;
  });
}
