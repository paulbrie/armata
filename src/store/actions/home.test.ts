import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG, DEFAULT_REWARDS } from "@/lib/lite/defaults";
import { LITE_SAVE_VERSION, type LiteSave } from "@/schemas/entities/lite";
import { $home, initialHomeState } from "@/store/subjects";
import { homeSave, loadHomeNetworks, setHomeDeps } from "@/store/actions/home";

const save: LiteSave = { version: LITE_SAVE_VERSION, config: DEFAULT_CONFIG, rewards: DEFAULT_REWARDS, generation: 40, slots: [{ kind: "tank", params: [1, 2] }], history: [] };
const network = { name: "G.40", generation: 40, hidden: 16, wins: 3, maps: 3 };

afterEach(() => {
  setHomeDeps(null);
  $home.next(initialHomeState());
});

describe("the home page's battle networks (#667)", () => {
  it("reads the save shown on the home page once, keeping its networks out of the store", async () => {
    const home = vi.fn(async () => ({ network, save }));
    setHomeDeps({ api: () => ({ home }) });
    const loading = loadHomeNetworks();
    expect($home.getValue().status).toBe("loading");
    await loading;
    await loadHomeNetworks();
    expect(home).toHaveBeenCalledTimes(1);
    expect($home.getValue()).toEqual({ status: "ready", network });
    expect(homeSave()).toEqual(save);
  });

  it("plays the rules when there's none, or it can't be read", async () => {
    setHomeDeps({ api: () => ({ home: async () => ({ network: null, save: null }) }) });
    await loadHomeNetworks();
    expect($home.getValue()).toEqual({ status: "ready", network: null });
    expect(homeSave()).toBeNull();

    $home.next(initialHomeState());
    setHomeDeps({
      api: () => ({
        home: async () => {
          throw new Error("offline");
        },
      }),
    });
    await loadHomeNetworks();
    expect($home.getValue()).toEqual({ status: "failed", network: null });
    expect(homeSave()).toBeNull();
  });
});
