import { describe, expect, it } from "vitest";
import { paramCount, UNIT_NET } from "../brain";
import { DEFAULT_CONFIG, DEFAULT_REWARDS } from "../defaults";
import { result } from "../sim";
import { ARMY, armyWith } from "../units";
import { BIG, H, M, M_STRIDE, MARKS_STRIDE, packBattle, packTables, readResult, slotOffsets, startWorld, STATE_STRIDE, TABLES, W, W_STRIDE, WEAPONS_AT } from "./layout";
import { shaderSource } from "./shader";

describe("lite GPU layout", () => {
  it("lays each army's machines out with their weapons, each kind of weapon once", () => {
    const tables = packTables(ARMY);
    // blue's tank: the M1A2 (side 0, kind 1)
    const abrams = 1 * M_STRIDE;
    expect(tables[abrams + M.speed]).toBeCloseTo(ARMY.blue.tank.speed, 5);
    expect(tables[abrams + M.front]).toBe(ARMY.blue.tank.armour.front);
    expect(tables[abrams + M.weapons]).toBe(ARMY.blue.tank.weapons.length);
    const gun = tables[abrams + M.weapon0]!;
    expect(tables[WEAPONS_AT + gun * W_STRIDE + W.pen]).toBe(ARMY.blue.tank.weapons[0]!.pen);
    // red's squad rides, its Igla can't hit the ground, the rifles' ammunition is unlimited
    const squad = 5 * M_STRIDE;
    expect(tables[squad + M.rides]).toBe(1);
    const igla = tables[squad + M.weapon0 + 2]!;
    expect(tables[WEAPONS_AT + igla * W_STRIDE + W.ground]).toBe(0);
    const rifles = tables[squad + M.weapon0]!;
    expect(tables[WEAPONS_AT + rifles * W_STRIDE + W.ammo]).toBe(Math.fround(BIG));
    // a weapon switched off (#473) is gone from its machine
    const without = packTables(armyWith({ blue: { tank: { weapons: [true, false] } } }));
    expect(without[abrams + M.weapons]).toBe(ARMY.blue.tank.weapons.length - 1);
  });

  it("starts a battle as the simulator does, and reads it back as `result` reads a world", () => {
    const config = { ...DEFAULT_CONFIG, opponent: "scripted" as const };
    const job = { brains: [], mapSeed: 101, seed: 101 };
    const world = startWorld(config, DEFAULT_REWARDS, job);
    const state = new Float32Array(STATE_STRIDE);
    const marks = new Uint32Array(MARKS_STRIDE);
    packBattle(world, 0, TABLES, true, state, 0, marks, 0, 7);
    expect(state[H.units]).toBe(world.units.length);
    expect(state[H.duration]).toBe(config.duration);
    expect(readResult(state, 0)).toEqual(result(world));
  });

  it("finds each slot's network: the units', the reinforcements' (one per kind), then the commander's", () => {
    expect(slotOffsets(3, 16)).toEqual(Array.from({ length: 9 }, (_, slot) => slot * paramCount(16, UNIT_NET)));
  });

  it("writes the shader with the layout's numbers", () => {
    const source = shaderSource();
    expect(source).toContain(`const STATE_STRIDE = ${STATE_STRIDE}u;`);
    expect(source).toContain("@compute @workgroup_size(64)");
    expect(source).not.toMatch(/\$\{/);
  });

  it("says where red's networks start under self-play (#474), −1 when red plays by its rules", () => {
    const config = { ...DEFAULT_CONFIG, opponent: "self" as const };
    const world = startWorld(config, DEFAULT_REWARDS, { brains: [], mapSeed: 101, seed: 101 });
    const state = new Float32Array(STATE_STRIDE);
    const marks = new Uint32Array(MARKS_STRIDE);
    packBattle(world, 0, TABLES, true, state, 0, marks, 0, 7, 12345);
    expect(state[H.rivals]).toBe(12345);
    packBattle(world, 0, TABLES, true, state, 0, marks, 0, 7);
    expect(state[H.rivals]).toBe(-1);
    // red is on the field under self-play
    expect(world.units.some((unit) => unit.side === "red" && !unit.reserve)).toBe(true);
  });
});
