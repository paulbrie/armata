import { batch } from "subjecto";
import { $home } from "@/store/subjects";
import type { HomeState } from "@/store/types";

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

export function handleHomeSpeed(speed: number): void {
  $home.getValue().speed = speed;
}
