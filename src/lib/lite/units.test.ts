import { describe, expect, it } from "vitest";
import { AbilityOverridesSchema, LiteConfigSchema } from "@/schemas/entities/lite";
import { DEFAULT_CONFIG } from "./defaults";
import { createWorld, DEFAULT_REWARDS, freeTransport, step, type Action, type Unit, type World } from "./sim";
import { createMatch } from "./trainer";
import { abilitiesOf, ARMY, armyWith, changeAbilities, DT, scatterHit, withAbilities, type AbilityOverrides, type Roster } from "./units";

/** #473, each army's machines as the person changed them. */

const NONE: Roster = { infantry: 0, tank: 0, helicopter: 0, transport: 0, artillery: 0 };
const still: Action = { mx: 0, mz: 0, ride: 0, hold: 1 };
const board: Action = { mx: 0, mz: 0, ride: 1, hold: 1 };

function world(blue: Partial<Roster>, units: AbilityOverrides): World {
  return createWorld({ mapSeed: 1, duration: 600, blue: { ...NONE, ...blue }, red: null, rewards: DEFAULT_REWARDS, army: armyWith(units) });
}

/** two units side by side, a few metres apart: whoever rides can board the other at once */
function sideBySide(first: Unit, second: Unit) {
  first.x = first.px = 1000;
  second.x = second.px = 1012;
  first.z = first.pz = second.z = second.pz = 300;
}

describe("unit abilities", () => {
  it("fields the machines as they are when nothing is changed", () => {
    expect(armyWith(undefined)).toBe(ARMY);
    expect(armyWith({})).toBe(ARMY);
    expect(ARMY.blue.infantry.rides).toBe(true);
    expect(ARMY.blue.transport.seats).toBeGreaterThan(0);
    expect(ARMY.blue.tank.rides).toBe(false);
  });

  it("changes one army's machine only, and takes off the weapons switched off", () => {
    const army = armyWith({ red: { tank: { speed: 20, weapons: [true, false] } } });
    expect(army.red.tank.speed).toBe(20);
    expect(army.red.tank.weapons.map((weapon) => weapon.name)).toEqual([ARMY.red.tank.weapons[0]!.name, ARMY.red.tank.weapons[2]!.name]);
    expect(army.blue.tank).toEqual(ARMY.blue.tank);
    expect(army.red.tank.armour).toEqual(ARMY.red.tank.armour);
  });

  it("never lets a machine that carries ride", () => {
    expect(withAbilities(ARMY.blue.infantry, { seats: 2 }).rides).toBe(false);
    expect(withAbilities(ARMY.blue.tank, { rides: true }).rides).toBe(true);
  });

  it("keeps only what differs from the machine, and puts a kind back as it was", () => {
    const own = abilitiesOf(ARMY.blue.helicopter);
    let units = changeAbilities({}, "blue", "helicopter", { seats: 2, speed: own.speed });
    expect(units).toEqual({ blue: { helicopter: { seats: 2 } } });
    units = changeAbilities(units, "blue", "helicopter", { weapons: [true, true] });
    expect(units).toEqual({ blue: { helicopter: { seats: 2 } } });
    units = changeAbilities(units, "blue", "helicopter", { seats: own.seats });
    expect(units).toEqual({});
    expect(changeAbilities({ blue: { tank: { hp: 50 } } }, "blue", "tank", null)).toEqual({});
  });

  it("lets a helicopter given seats carry the infantry, and an IFV without seats carry none", () => {
    const battle = world({ infantry: 1, helicopter: 1, transport: 1 }, { blue: { helicopter: { seats: 1 }, transport: { seats: 0 } } });
    const [squad, helicopter, ifv] = [battle.units.find((unit) => unit.kind === "infantry")!, battle.units.find((unit) => unit.kind === "helicopter")!, battle.units.find((unit) => unit.kind === "transport")!];
    sideBySide(squad, ifv);
    expect(freeTransport(battle, squad, 50)).toBeNull();
    sideBySide(squad, helicopter);
    step(battle, battle.units.map((unit) => (unit === squad ? board : still)));
    expect(squad.aboard).toBe(helicopter.id);
  });

  it("boards only what rides: infantry told not to stays on foot, a tank told to rides", () => {
    const battle = world({ infantry: 1, tank: 1, transport: 1 }, { blue: { infantry: { rides: false }, tank: { rides: true }, transport: { seats: 2 } } });
    const [squad, tank, ifv] = [battle.units.find((unit) => unit.kind === "infantry")!, battle.units.find((unit) => unit.kind === "tank")!, battle.units.find((unit) => unit.kind === "transport")!];
    sideBySide(squad, ifv);
    tank.x = tank.px = 1006;
    tank.z = tank.pz = 300;
    step(battle, battle.units.map((unit) => (unit === ifv ? still : board)));
    expect(squad.aboard).toBe(-1);
    expect(tank.aboard).toBe(ifv.id);
  });

  it("plays a training's battles with the settings' machines", () => {
    const config = { ...DEFAULT_CONFIG, units: { blue: { tank: { hp: 250 } } } };
    const match = createMatch(config, DEFAULT_REWARDS, [], 1);
    const tank = match.world.units.find((unit) => unit.side === "blue" && unit.kind === "tank")!;
    expect(tank.hp).toBe(250);
    expect(match.world.units.find((unit) => unit.side === "red" && unit.kind === "tank")!.hp).toBe(ARMY.red.tank.hp);
  });

  it("reads saves from before the units could be changed, and refuses what no machine can be", () => {
    const before: Partial<typeof DEFAULT_CONFIG> = { ...DEFAULT_CONFIG };
    delete before.units;
    expect(LiteConfigSchema.parse(before).units).toEqual({});
    expect(AbilityOverridesSchema.safeParse({ blue: { transport: { seats: 99 } } }).success).toBe(false);
    expect(AbilityOverridesSchema.safeParse({ red: { tank: { speed: 0 } } }).success).toBe(false);
    expect(AbilityOverridesSchema.safeParse({ red: { tank: { speed: 20, weapons: [false] } } }).success).toBe(true);
  });
});

describe("Armata's figures (#668)", () => {
  const named = (name: string) => [...Object.values(ARMY.blue), ...Object.values(ARMY.red)].flatMap((kind) => kind.weapons).find((weapon) => weapon.name === name)!;

  it("takes its machines' ranges, penetration, damage, armour, hp, sight and speed", () => {
    const abrams = ARMY.blue.tank;
    expect(abrams.weapons[0]).toMatchObject({ range: 750, pen: 325, damage: 50, reload: 3.5, ammo: 20, speed: 400 });
    expect(abrams).toMatchObject({ hp: 200, sight: 350, armour: { front: 400, side: 100, rear: 60, top: 35, heat: 1 }, cost: 480 });
    // 60 km/h on a road, ×0.7 across country for tracks
    expect(abrams.speed).toBeCloseTo((60 / 3.6) * 0.7, 5);
    expect(ARMY.red.tank.armour.front).toBeGreaterThan(abrams.weapons[0]!.pen);
    expect(named("Javelin (top attack)")).toMatchObject({ range: 900, minRange: 100, pen: 200, damage: 105, guidance: "saclos", topAttack: true });
    expect(named("Howitzer HE")).toMatchObject({ range: 1300, minRange: 150, splash: 36, damage: 200, indirect: true });
    // a rifle squad: 8 soldiers of 67 hp, 14 km/h on foot ×0.8
    expect(ARMY.red.infantry.hp).toBe(8 * 67);
    expect(ARMY.red.infantry.speed).toBeCloseTo((14 / 3.6) * 0.8, 5);
  });

  it("fires Armata's sustained rate in whole steps: bursts, the aim between them and the reload", () => {
    for (const kind of [...Object.values(ARMY.blue), ...Object.values(ARMY.red)])
      for (const weapon of kind.weapons) expect(weapon.reload / DT).toBeCloseTo(Math.round(weapon.reload / DT), 9);
    // the HMG: 50 rounds of 35, 0.1 s apart, in bursts of 5 with up to 1 s between, then 3 s to reload
    const hmg = named("HMG (12.7 mm)");
    expect(hmg.damage / hmg.reload).toBeCloseTo((50 * 35) / (50 * 0.1 + 9 * 1 + 3), 1);
    // the squad's rifles: 8 soldiers, 30 rounds in bursts of 3
    const rifles = named("Rifles (8 soldiers)");
    expect(rifles.damage / rifles.reload).toBeCloseTo((8 * 30 * 35) / (30 * 0.1 + 9 * 1), 1);
    expect(rifles.ammo).toBe(Number.POSITIVE_INFINITY);
  });

  it("fits a gun's chance to hit to its scatter, at a tenth of its range and at the whole of it", () => {
    expect(scatterHit(3.43, 1, [1.8, 1.2])).toBeCloseTo(1, 5);
    const ap = ARMY.red.tank.weapons[0]!;
    const far = scatterHit(3.43, ap.range, [1.8, 1.2]);
    expect(far).toBeGreaterThan(0.15);
    expect(far).toBeLessThan(0.3);
    expect(ap.accuracy * 0.5 ** (ap.range / ap.halfRange)).toBeCloseTo(far, 2);
    // a guided missile barely misses
    expect(ARMY.red.transport.weapons[1]!).toMatchObject({ guidance: "saclos", halfRange: 100_000 });
  });
});
