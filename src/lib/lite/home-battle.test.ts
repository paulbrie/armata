import { describe, expect, it } from "vitest";
import { LITE_SAVE_VERSION, type LiteSave } from "@/schemas/entities/lite";
import { ARMATA_LAYOUT } from "./armata/trainer";
import { DEFAULT_CONFIG, DEFAULT_REWARDS } from "./defaults";
import { seededRandom } from "./map";
import { HOME_DURATION_S, HOME_MAP_SEEDS, homeMapSeed, homeSetup } from "./home-battle";
import { createSlots, saveSlots } from "./trainer";

const saveOf = (hidden: number): LiteSave => {
  const config = { ...DEFAULT_CONFIG, hidden };
  return { version: LITE_SAVE_VERSION, config, rewards: { ...DEFAULT_REWARDS, kill: 33 }, generation: 9, slots: saveSlots(createSlots(config, seededRandom(hidden), undefined, ARMATA_LAYOUT)), history: [] };
};

describe("the home page's battle setup (#733)", () => {
  it("plays West's save against East's on Armata's engine (a duel), East fitted to West's size", () => {
    const west = saveOf(16);
    const setup = homeSetup(west, saveOf(8), 103, "medium");
    expect(setup.config).toMatchObject({ mapSize: "medium", duration: HOME_DURATION_S, hidden: 16 });
    // #945: Armata's engine, the one simulator (a save's old setting left out)
    expect(setup.config).not.toHaveProperty("sim");
    expect(setup.rewards.kill).toBe(33);
    expect(setup.duel).toBe(true);
    expect(setup.job.mapSeed).toBe(103);
    expect(Array.from(setup.job.brains[0]!)).toEqual(west.slots[0]!.params);
    expect(setup.job.rivals!.map((params) => params.length)).toEqual(setup.job.brains.map((params) => params.length));
  });

  it("plays Armata's AI East with one save, and fresh networks West with none", () => {
    expect(homeSetup(saveOf(16), null, 101, "small")).toMatchObject({ duel: false, job: { rivals: null } });
    const fresh = homeSetup(null, null, 101, "small");
    expect(fresh.duel).toBe(false);
    expect(fresh.job.brains.length).toBe(ARMATA_LAYOUT.slotKinds(fresh.config).length);
  });

  it("lets each save play its kinds to the zones as it was trained to", () => {
    const west = saveOf(16);
    const east = { ...saveOf(16), config: { ...saveOf(16).config, zones: "split" as const } };
    const setup = homeSetup(west, east, 101, "small");
    expect(setup.config.zones).toBe("one");
    expect(setup.job.rivalSplit).toBe(true);
    expect(homeSetup(west, null, 101, "small").job.rivalSplit).toBeUndefined();
  });

  it("picks one of its maps", () => {
    expect(homeMapSeed(() => 0)).toBe(HOME_MAP_SEEDS[0]);
    expect(homeMapSeed(() => 0.999)).toBe(HOME_MAP_SEEDS.at(-1));
  });
});
