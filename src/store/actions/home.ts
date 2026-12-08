import { homeLiteApiClient, type HomeLiteApiClient } from "@/services/client/lite-networks-api-client";
import { handleHomeFailed, handleHomeLoaded, handleHomeLoading, handleHomePick, handleHomeSpeed } from "@/store/handlers/home";
import { $home } from "@/store/subjects";
import type { HomePick, HomeState } from "@/store/types";
import type { TinyLiteSave as LiteSave } from "@/schemas/entities/lite";

/**
 * #667, the home page's battle: the saves admins show there, listed once per page. #669: each battle, two of them fight
 * (two different picked at random, or those the visitor chose; the plain rules where there's none); a save's networks
 * are read when it first plays and stay out of the store (thousands of weights, read by the simulator, never rendered).
 */

export interface HomeDeps {
  api: () => Pick<HomeLiteApiClient, "home" | "homeSave">;
  random: () => number;
}

type Side = "blue" | "red";
/** a side of a battle: a save's name and networks, or null (the plain rules) */
export type HomePlayer = { name: string; save: LiteSave } | null;

const defaults: HomeDeps = { api: () => homeLiteApiClient, random: Math.random };
let deps: HomeDeps = defaults;
const saves = new Map<string, Promise<LiteSave | null>>();

/** Tests: fakes in place of the API and the dice (nothing given: the real ones back). */
export function setHomeDeps(next: Partial<HomeDeps> | null): void {
  deps = next ? { ...defaults, ...next } : defaults;
  saves.clear();
}

/** Lists the saves the home page shows (once; a failure leaves the battle on plain rules). */
export async function loadHomeNetworks(): Promise<void> {
  if ($home.getValue().status !== "idle") return;
  handleHomeLoading();
  try {
    const { networks } = await deps.api().home();
    handleHomeLoaded(networks);
  } catch {
    handleHomeFailed();
  }
}

/** The visitor picks who plays a side; the other side, if it had the same save, goes back to random (two different). */
export function setHomePick(side: Side, pick: HomePick): void {
  const other: Side = side === "blue" ? "red" : "blue";
  const current = $home.getValue().pick;
  const next = { ...current, [side]: pick } as HomeState["pick"];
  if (pick !== "random" && pick !== "rules" && next[other] === pick) next[other] = "random";
  handleHomePick(next);
}

export function setHomeSpeed(speed: number): void {
  if (Number.isFinite(speed) && speed > 0) handleHomeSpeed(speed);
}

/**
 * Who plays the next battle, by id (null: the plain rules): each side as the visitor picked it; a random side, a save
 * shown that the other side doesn't play (none left: the rules). A picked save no longer shown counts as random.
 */
export function homeMatchIds(state: Pick<HomeState, "networks" | "pick">, random: () => number): Record<Side, string | null> {
  const shown = new Set(state.networks.map((network) => network.id));
  const fixed = (pick: HomePick): string | null | undefined => (pick === "rules" ? null : pick !== "random" && shown.has(pick) ? pick : undefined);
  const chosen: Record<Side, string | null | undefined> = { blue: fixed(state.pick.blue), red: fixed(state.pick.red) };
  for (const side of ["blue", "red"] as const) {
    if (chosen[side] !== undefined) continue;
    const taken = new Set([chosen.blue, chosen.red]);
    const pool = state.networks.map((network) => network.id).filter((id) => !taken.has(id));
    chosen[side] = pool.length ? pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]! : null;
  }
  return { blue: chosen.blue ?? null, red: chosen.red ?? null };
}

function saveOf(id: string): Promise<LiteSave | null> {
  let read = saves.get(id);
  if (!read) {
    read = deps
      .api()
      .homeSave(id)
      .then(({ save }) => save)
      .catch(() => {
        // read again next time (a passing failure); this battle plays the rules
        saves.delete(id);
        return null;
      });
    saves.set(id, read);
  }
  return read;
}

/** The next battle's two sides: their saves (read once each), or null where the rules play (none, or one unreadable). */
export async function nextHomeMatch(): Promise<Record<Side, HomePlayer>> {
  const state = $home.getValue();
  const ids = homeMatchIds(state, deps.random);
  const player = async (id: string | null): Promise<HomePlayer> => {
    if (!id) return null;
    const save = await saveOf(id);
    const network = state.networks.find((each) => each.id === id);
    return save && network ? { name: network.name, save } : null;
  };
  const [blue, red] = await Promise.all([player(ids.blue), player(ids.red)]);
  return { blue, red };
}
