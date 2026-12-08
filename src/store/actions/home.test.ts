import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG, DEFAULT_REWARDS } from "@/lib/lite/defaults";
import { TINY_SAVE_VERSION as LITE_SAVE_VERSION, type TinyLiteSave as LiteSave } from "@/schemas/entities/lite";
import { $home, initialHomeState } from "@/store/subjects";
import { homeMatchIds, loadHomeNetworks, nextHomeMatch, setHomeDeps, setHomePick, setHomeSpeed } from "@/store/actions/home";

const saveOf = (generation: number): LiteSave => ({
  version: LITE_SAVE_VERSION,
  config: DEFAULT_CONFIG,
  rewards: DEFAULT_REWARDS,
  generation,
  slots: [{ kind: "tank", params: [1, 2] }],
  history: [],
});
const ids = ["0b6f3c38-6f4a-4b5e-9a39-2a4f4f1e0a01", "0b6f3c38-6f4a-4b5e-9a39-2a4f4f1e0a02", "0b6f3c38-6f4a-4b5e-9a39-2a4f4f1e0a03"];
const networks = ids.map((id, n) => ({ id, name: `G.${n}`, generation: n, hidden: 16, wins: null, maps: null }));

function fakeApi(shown = networks) {
  return {
    home: vi.fn(async () => ({ networks: shown })),
    homeSave: vi.fn(async (id: string) => {
      const network = shown.find((each) => each.id === id)!;
      return { network, save: saveOf(network.generation) };
    }),
  };
}

afterEach(() => {
  setHomeDeps(null);
  $home.next(initialHomeState());
});

describe("the home page's battle networks (#667, #669)", () => {
  it("lists the saves shown on the home page once", async () => {
    const api = fakeApi();
    setHomeDeps({ api: () => api });
    const loading = loadHomeNetworks();
    expect($home.getValue().status).toBe("loading");
    await loading;
    await loadHomeNetworks();
    expect(api.home).toHaveBeenCalledTimes(1);
    expect($home.getValue()).toMatchObject({ status: "ready", networks });
  });

  it("plays the rules when the list can't be read", async () => {
    setHomeDeps({
      api: () => ({
        ...fakeApi(),
        home: async () => {
          throw new Error("offline");
        },
      }),
    });
    await loadHomeNetworks();
    expect($home.getValue()).toMatchObject({ status: "failed", networks: [] });
    expect(await nextHomeMatch()).toEqual({ blue: null, red: null });
  });

  it("picks two different saves at random, the rules where there aren't enough", () => {
    const pick = { blue: "random", red: "random" } as const;
    const first = () => 0;
    expect(homeMatchIds({ networks, pick }, first)).toEqual({ blue: ids[0], red: ids[1] });
    const last = () => 0.999;
    expect(homeMatchIds({ networks, pick }, last)).toEqual({ blue: ids[2], red: ids[1] });
    for (let n = 0; n < 50; n += 1) {
      const match = homeMatchIds({ networks, pick }, Math.random);
      expect(match.blue).not.toBe(match.red);
    }
    expect(homeMatchIds({ networks: networks.slice(0, 1), pick }, first)).toEqual({ blue: ids[0], red: null });
    expect(homeMatchIds({ networks: [], pick }, first)).toEqual({ blue: null, red: null });
  });

  it("plays what the visitor picked: a save, the rules, a random one never the other side's", () => {
    expect(homeMatchIds({ networks, pick: { blue: "random", red: ids[0]! } }, () => 0)).toEqual({ blue: ids[1], red: ids[0] });
    expect(homeMatchIds({ networks, pick: { blue: "rules", red: "random" } }, () => 0)).toEqual({ blue: null, red: ids[0] });
    expect(homeMatchIds({ networks, pick: { blue: ids[2]!, red: "rules" } }, () => 0)).toEqual({ blue: ids[2], red: null });
    // a save no longer shown: random
    expect(homeMatchIds({ networks: networks.slice(1), pick: { blue: ids[0]!, red: "rules" } }, () => 0)).toEqual({ blue: ids[1], red: null });
  });

  it("never lets both sides pick the same save, and takes a speed", () => {
    setHomePick("blue", ids[0]!);
    setHomePick("red", ids[0]!);
    expect($home.getValue().pick).toEqual({ blue: "random", red: ids[0] });
    setHomePick("blue", "rules");
    setHomePick("red", "rules");
    expect($home.getValue().pick).toEqual({ blue: "rules", red: "rules" });
    setHomeSpeed(16);
    setHomeSpeed(0);
    expect($home.getValue().speed).toBe(16);
  });

  it("reads a save's networks when it first plays, once, and the rules where one can't be read", async () => {
    const api = fakeApi();
    setHomeDeps({ api: () => api, random: () => 0 });
    await loadHomeNetworks();
    expect(await nextHomeMatch()).toEqual({ blue: { name: "G.0", save: saveOf(0) }, red: { name: "G.1", save: saveOf(1) } });
    await nextHomeMatch();
    expect(api.homeSave).toHaveBeenCalledTimes(2);

    api.homeSave.mockRejectedValueOnce(new Error("offline"));
    setHomePick("blue", ids[2]!);
    expect((await nextHomeMatch()).blue).toBeNull();
    // read again next time
    expect((await nextHomeMatch()).blue).toEqual({ name: "G.2", save: saveOf(2) });
  });
});
