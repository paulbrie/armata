import { describe, expect, it } from "vitest";
import { AbilityOverridesSchema, LiteConfigSchema } from "@/schemas/entities/lite";
import { DEFAULT_CONFIG } from "./defaults";
import { createWorld, DEFAULT_REWARDS, freeTransport, step, type Action, type Unit, type World } from "./sim";
import { createMatch } from "./trainer";
import { abilitiesOf, ARMY, armyWith, changeAbilities, withAbilities, type AbilityOverrides, type Roster } from "./units";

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
