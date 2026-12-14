import { describe, expect, it } from "vitest";
import { LITE_SAVE_VERSION, type LiteSave } from "@/schemas/entities/lite";
import { ARMATA_LAYOUT } from "./armata/trainer";
import { DEFAULT_CONFIG, DEFAULT_REWARDS } from "./defaults";
import { seededRandom } from "./map";
import { HOME_STOP_AFTER_S, HOME_FRESH_SEEDS, HOME_MAP_SEEDS, homeFreshSeed, homeMapSeed, homeSetup, isHomeMapSeed } from "./home-battle";
import { createSlots, saveSlots } from "./trainer";
import { APACHE_RULE_SET } from "./armata/rules";

const saveOf = (hidden: number): LiteSave => {
  const config = { ...DEFAULT_CONFIG, hidden };
  return { version: LITE_SAVE_VERSION, config, rewards: { ...DEFAULT_REWARDS, kill: 33 }, generation: 9, slots: saveSlots(createSlots(config, seededRandom(hidden), undefined, ARMATA_LAYOUT)), history: [] };
};

describe("the home page's battle setup (#733)", () => {
  it("plays West's save against East's on Armata's engine (a duel), East fitted to West's size", () => {
    const west = saveOf(16);
    const setup = homeSetup(west, saveOf(8), 103, "medium");
    expect(setup.config).toMatchObject({ mapSize: "medium", duration: DEFAULT_CONFIG.duration, hidden: 16 });
    // #945: not cut at a length: until Armata ends it (this at most)
    expect(setup.job.stopAfterS).toBe(HOME_STOP_AFTER_S);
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

  it("plays each save's rule sets and experts: West's by its settings, East's as its own (#945)", () => {
    const ruled = { ...saveOf(16), config: { ...saveOf(16).config, ruleSets: [APACHE_RULE_SET], experts: ["apache" as const] } };
    // West: its settings, rule sets included
    expect(homeSetup(ruled, null, 101, "small").config.ruleSets).toEqual([APACHE_RULE_SET]);
    // East: its own, on the job (red's seat plays them)
    expect(homeSetup(saveOf(16), ruled, 101, "small").job.rivalExperts).toEqual({ experts: ["apache"], ruleSets: [APACHE_RULE_SET] });
    // none: nothing
    expect(homeSetup(saveOf(16), saveOf(16), 101, "small").job).not.toHaveProperty("rivalExperts");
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

  it("draws a brand-new map from a bounded pool, and knows the maps it may play (#945)", () => {
    const { first, count } = HOME_FRESH_SEEDS;
    expect(homeFreshSeed(() => 0)).toBe(first);
    expect(homeFreshSeed(() => 0.999999)).toBe(first + count - 1);
    for (const seed of HOME_MAP_SEEDS) expect(isHomeMapSeed(seed)).toBe(true);
    expect(isHomeMapSeed(first)).toBe(true);
    expect(isHomeMapSeed(first + count - 1)).toBe(true);
    // nothing else: the server makes and keeps each map it's asked for
    for (const seed of [first - 1, first + count, 104, 5000, 1001.5, -3]) expect(isHomeMapSeed(seed)).toBe(false);
  });
});
