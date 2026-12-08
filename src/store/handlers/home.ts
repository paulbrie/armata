import { batch } from "subjecto";
import { $home } from "@/store/subjects";
import type { HomeState } from "@/store/types";

// $home (#667): the home page's battle, the save it plays. No I/O here.

export function handleHomeLoading(): void {
  $home.getValue().status = "loading";
}

export function handleHomeLoaded(network: HomeState["network"]): void {
  batch(() => {
    const state = $home.getValue();
    state.network = network;
    state.status = "ready";
  });
}

export function handleHomeFailed(): void {
  batch(() => {
    const state = $home.getValue();
    state.network = null;
    state.status = "failed";
  });
}
