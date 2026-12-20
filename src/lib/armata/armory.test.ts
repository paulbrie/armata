import { describe, expect, it } from "vitest";
import { armoryOf, armoryRows, factionsOf, reachOf, type ArmoryFilter } from "./armory";

const briefing = {
  rules: {
    weapons: {
      hmg: { name: "HMG", range_m: 500, penetration: 20, damage: 35, reload_s: 3, magazine: { rounds: 50 }, ammo: "unlimited", trajectory: "direct", targets: { ground: { range_m: 500 }, low_air: { range_m: 300 } } },
      javelin: { name: "Javelin", range_m: 900, min_range_m: 100, penetration: 200, damage: 105, ammo: 3, guidance: "stationary", top_attack: { loft_m: 60 }, stationary: true, targets: { ground: { range_m: 900 } } },
      // armata.game's 2026-12-11 build: `heard_as` in place of `name`
      rifle: { heard_as: "Rifle", range_m: 300, penetration: 5, damage: 35, ammo: "unlimited", targets: { ground: { range_m: 300 } } },
    },
    catalog: [
      {
        soldiers: {
          squad__rifleman: { name: "Rifleman", hp: 67, mounts: [{ name: "Rifle", weapons: ["rifle"] }] },
          squad__gunner: { name: "Gunner", hp: 67, mounts: [{ name: "AT", weapons: ["javelin", { row: "rifle" }] }] },
        },
        units: {
          vbl: {
            name: "VBL",
            description: "Machine-gun scout",
            cost: 90,
            roles: ["recon"],
            roster: { factions: ["europe"], category: "rec", variant: "Machine-gun scout" },
            body: { hull: { hp: 45, armor: { front: 10, side: 8, rear: 6, roof: 5 }, weight_class: "light" } },
            mobility: { wheeled: { road_kmh: 100 } },
            sensors: { ground_m: 650, low_air_m: 650, high_air_m: 300 },
            capabilities: { carriage: { seats: 3 } },
            mounts: [{ name: "HMG", weapons: ["hmg"] }],
          },
          squad: {
            name: "Rifle Squad",
            cost: 90,
            roles: ["infantry"],
            roster: { factions: ["us", "europe"], category: "inf" },
            body: { squad: { slots: ["squad__gunner", "squad__rifleman", "squad__rifleman"] } },
            mobility: { foot: { road_kmh: 14 } },
            sensors: { ground_m: 600 },
          },
          jet: {
            name: "F-16C",
            cost: 370,
            roles: ["recon"],
            roster: { factions: ["us"], category: "air" },
            body: { hull: { hp: 120 } },
            mobility: { air: { cruise_kmh: 650, flight: "fixed_wing" } },
            mounts: [],
          },
          later: { name: "Planned", cost: 100, planned: true, roster: { factions: ["us"] } },
          free: { name: "Not for sale", roster: { factions: ["us"] } },
        },
      },
    ],
  },
};

describe("armoryOf", () => {
  const units = armoryOf(briefing);
  const unit = (key: string) => units.find((each) => each.key === key)!;

  it("keeps only units on sale", () => {
    expect(units.map((each) => each.key).sort()).toEqual(["jet", "squad", "vbl"]);
  });

  it("reads a vehicle's figures and its weapons", () => {
    expect(unit("vbl")).toMatchObject({
      name: "VBL",
      variant: "Machine-gun scout",
      factions: ["europe"],
      category: "rec",
      hp: 45,
      armour: { front: 10, side: 8, rear: 6, roof: 5 },
      movement: "wheeled",
      speedKmh: 100,
      seats: 3,
      sightM: { ground: 650, lowAir: 650, highAir: 300 },
    });
    expect(unit("vbl").weapons).toEqual([
      expect.objectContaining({ id: "hmg", mount: "HMG", rangeM: 500, magazine: 50, ammo: null, ground: true, air: true, airRangeM: 300 }),
    ]);
  });

  it("gives a squad its soldiers' hit points together and each weapon once", () => {
    expect(unit("squad")).toMatchObject({ hp: 201, soldiers: 3, armour: null, movement: "foot" });
    expect(unit("squad").weapons.map((weapon) => [weapon.id, weapon.name, weapon.mount])).toEqual([
      ["javelin", "Javelin", "Gunner"],
      // a mount's weapon by its row, named by its heard_as (armata.game's 2026-12-11 build)
      ["rifle", "Rifle", "Gunner"],
    ]);
    expect(unit("squad").weapons[0]).toMatchObject({ guided: true, topAttack: true, stationary: true, ammo: 3, minRangeM: 100, air: false });
  });

  it("names an aircraft's flight and its cruise speed", () => {
    expect(unit("jet")).toMatchObject({ movement: "fixed_wing", speedKmh: 650, weapons: [] });
  });

  it("skips a value it can't read, not the unit or the weapon", () => {
    const odd = structuredClone(briefing) as typeof briefing & Record<string, never>;
    const rules = odd.rules as unknown as { weapons: Record<string, Record<string, unknown>>; catalog: { units: Record<string, Record<string, unknown>> }[] };
    rules.weapons.hmg!.ammo = "3 salvos";
    (rules.weapons.hmg!.targets as Record<string, unknown>).high_air = null;
    (rules.catalog[0]!.units.vbl!.mobility as Record<string, unknown>).amphibious = true;
    const vbl = armoryOf(odd).find((each) => each.key === "vbl")!;
    expect(vbl).toMatchObject({ movement: "wheeled", speedKmh: 100 });
    expect(vbl.weapons[0]).toMatchObject({ id: "hmg", ammo: null, air: true, airRangeM: 300 });
  });

  it("is empty for something that isn't a briefing", () => {
    expect(armoryOf({ nope: true })).toEqual([]);
  });
});

describe("armoryRows", () => {
  const units = armoryOf(briefing);
  const all: ArmoryFilter = { faction: "all", category: "all", query: "", sort: "cost", descending: false };
  const keys = (filter: Partial<ArmoryFilter>) => armoryRows(units, { ...all, ...filter }).map((unit) => unit.key);

  it("filters by faction, category and words", () => {
    expect(keys({ faction: "us" })).toEqual(["squad", "jet"]);
    expect(keys({ faction: "europe", category: "rec" })).toEqual(["vbl"]);
    expect(keys({ query: "machine scout" })).toEqual(["vbl"]);
    expect(keys({ query: "infantry" })).toEqual(["squad"]);
  });

  it("sorts by a figure, ties by cost then name", () => {
    expect(keys({ sort: "range", descending: true })).toEqual(["squad", "vbl", "jet"]);
    expect(keys({ sort: "name" })).toEqual(["jet", "squad", "vbl"]);
    expect(keys({})).toEqual(["squad", "vbl", "jet"]);
    expect(reachOf(units.find((unit) => unit.key === "jet")!)).toBe(0);
  });

  it("offers US and the East first (Russia since armata.game's api 3 build, #967; Eastern before)", () => {
    expect(factionsOf(units)).toEqual(["us", "europe"]);
    expect(factionsOf([...units, { ...units[0]!, factions: ["eastern"] }])).toEqual(["us", "eastern", "europe"]);
    expect(factionsOf([...units, { ...units[0]!, factions: ["russia", "china"] }])).toEqual(["us", "russia", "china", "europe"]);
  });
});
