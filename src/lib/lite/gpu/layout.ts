import { INPUTS, OUTPUTS, paramCount, UNIT_NET } from "../brain";
import { COMMAND_STEPS, COMMANDER_NET } from "../commander";
import { HEIGHT_POINTS, type LiteMap } from "../map";
import { CELLS, fieldTo, navFor } from "../nav";
import { createWorld, DT, type BattleResult, type RewardWeights, type World } from "../sim";
import type { BattleJob, LiteConfig } from "../trainer";
import { ARMY, armyWith, KINDS, MAX_WEAPONS, type KindStats, type Side, type UnitKind, type Weapon } from "../units";

/**
 * #470, how the GPU engine lays a batch of battles out in memory (`shader.ts` reads them at these offsets; both are
 * written from these numbers). Three buffers:
 * - `data` (read only): the machines and weapons tables, the maps (heights, blocks, zones, flow fields), the networks;
 * - `state` (f32): each battle's header, its units, their missiles and shells in the air, who hit whom this step;
 * - `marks` (u32, atomics): who sees whom, what each side sees, the damage each unit takes this step, each unit's
 *   random stream.
 * Pure: it builds and reads arrays, the WebGPU calls are `engine.ts`'.
 */

export const MAX_UNITS = 64;
export const FLIGHTS_PER_UNIT = 6;
export const MAX_HIDDEN = 32;
/** what "unlimited" (ammunition) and "unreachable" (a flow field) are on the GPU */
export const BIG = 1e30;

// —— the tables ——
export const M_STRIDE = 24;
export const M = {
  speed: 0,
  hp: 1,
  front: 2,
  side: 3,
  rear: 4,
  top: 5,
  heat: 6,
  sight: 7,
  signature: 8,
  air: 9,
  captures: 10,
  seats: 11,
  radius: 12,
  spacing: 13,
  stabilized: 14,
  eye: 15,
  height: 16,
  weapons: 17,
  /** 18, 19, 20: the weapons' indices in the weapons table */
  weapon0: 18,
  /** #473: it boards what has seats */
  rides: 21,
  /** #470: its price */
  cost: 22,
} as const;
export const W_STRIDE = 16;
export const W = {
  class: 0,
  range: 1,
  minRange: 2,
  pen: 3,
  damage: 4,
  reload: 5,
  ammo: 6,
  speed: 7,
  guidance: 8,
  topAttack: 9,
  air: 10,
  ground: 11,
  indirect: 12,
  splash: 13,
  accuracy: 14,
  halfRange: 15,
} as const;
export const MACHINES = 10;
export const MAX_WEAPON_KINDS = 40;
/** the weapons table starts after the machines' */
export const WEAPONS_AT = MACHINES * M_STRIDE;
export const TABLES = WEAPONS_AT + MAX_WEAPON_KINDS * W_STRIDE;
export const WEAPON_CLASS = { ke: 0, heat: 1, he: 2, bullet: 3 } as const;
export const GUIDANCE = { none: 0, saclos: 1, fireAndForget: 2 } as const;

// —— a map ——
export const MAP = {
  heights: 0,
  buildingCount: HEIGHT_POINTS * HEIGHT_POINTS,
  buildings: HEIGHT_POINTS * HEIGHT_POINTS + 1,
  zones: HEIGHT_POINTS * HEIGHT_POINTS + 1 + 60,
  blocked: HEIGHT_POINTS * HEIGHT_POINTS + 1 + 60 + 9,
  fields: HEIGHT_POINTS * HEIGHT_POINTS + 1 + 60 + 9 + CELLS * CELLS,
} as const;
export const MAX_BUILDINGS = 10;
export const MAP_ZONES = 3;
export const MAP_STRIDE = MAP.fields + MAP_ZONES * CELLS * CELLS;

// —— a battle's state ——
export const H = {
  map: 0,
  /** where its networks start in `data` */
  params: 1,
  duration: 2,
  fog: 3,
  units: 4,
  blue: 5,
  /** 6…15: the reward weights, in REWARD_KEYS' order */
  rewards: 6,
  time: 16,
  over: 17,
  scoreBlue: 18,
  scoreRed: 19,
  commanderBlue: 20,
  commanderRed: 21,
  /** 22…27: each zone's owner (0 none, 1 blue, 2 red) and progress */
  zones: 22,
  /** 28…47: the orders, side × 10 + kind × 2 + (zone, stance) */
  orders: 28,
  commander: 48,
  /** #470: the economy on, each side's credits, its roster's size, the units it bought */
  economy: 49,
  creditsBlue: 50,
  creditsRed: 51,
  rosterBlue: 52,
  rosterRed: 53,
  boughtBlue: 54,
  boughtRed: 55,
  /** #474, self-play: where red's networks (a copy of blue's layout) start in `data`; −1: red by its rules */
  rivals: 56,
} as const;
export const HEADER = 64;
export const REWARD_KEYS = ["damage", "kill", "death", "follow", "seeOne", "seeMany", "steady", "teamKill", "teamLoss", "teamZone"] as const satisfies readonly (keyof RewardWeights)[];
export const U_STRIDE = 32;
export const U = {
  x: 0,
  z: 1,
  px: 2,
  pz: 3,
  heading: 4,
  hp: 5,
  /** 6, 7, 8 */
  reload: 6,
  /** 9, 10, 11 */
  ammo: 9,
  aboard: 12,
  alive: 13,
  mx: 14,
  mz: 15,
  moved: 16,
  sinceFired: 17,
  reward: 18,
  side: 19,
  kind: 20,
  slot: 21,
  machine: 22,
  /** the way's length to its goal before the step's moves */
  before: 23,
  /** what it decided this step */
  actMx: 24,
  actMz: 25,
  actRide: 26,
  actHold: 27,
  /** #470: a reinforcement not bought yet */
  reserve: 28,
} as const;
export const F_STRIDE = 10;
export const F = { active: 0, weapon: 1, target: 2, x: 3, z: 4, fromX: 5, fromZ: 6, launched: 7, arrives: 8 } as const;
export const UNITS_AT = HEADER;
export const FLIGHTS_AT = UNITS_AT + MAX_UNITS * U_STRIDE;
export const HITS_AT = FLIGHTS_AT + MAX_UNITS * FLIGHTS_PER_UNIT * F_STRIDE;
export const STATE_STRIDE = HITS_AT + MAX_UNITS * MAX_UNITS;

// —— a battle's marks ——
export const VIEW_AT = 0;
export const SEEN_AT = MAX_UNITS * MAX_UNITS;
export const DAMAGE_AT = SEEN_AT + 2 * MAX_UNITS;
export const RNG_AT = DAMAGE_AT + MAX_UNITS;
/** #470: by side, by unit: 1 once that side has seen it */
export const KNOWN_AT = RNG_AT + MAX_UNITS;
export const MARKS_STRIDE = KNOWN_AT + 2 * MAX_UNITS;
/** damage is added up in thousandths of a hit point (atomics are integers) */
export const DAMAGE_SCALE = 1000;

/** The numbers the shader is written with. */
export const SHADER_CONSTANTS = {
  MAX_UNITS,
  FLIGHTS_PER_UNIT,
  MAX_HIDDEN,
  INPUTS,
  OUTPUTS,
  C_INPUTS: COMMANDER_NET.inputs,
  C_OUTPUTS: COMMANDER_NET.outputs,
  COMMAND_STEPS,
  DT,
};

const flag = (value: boolean) => (value ? 1 : 0);
const finite = (value: number) => (Number.isFinite(value) ? value : BIG);

/** The machines (side × 5 + kind) and their weapons, as the shader reads them. */
export function packTables(army: Record<Side, Record<UnitKind, KindStats>> = ARMY): Float32Array {
  const tables = new Float32Array(TABLES);
  const weapons: Weapon[] = [];
  (["blue", "red"] as const).forEach((side, s) =>
    KINDS.forEach((kind, k) => {
      const stats = army[side][kind];
      const at = (s * KINDS.length + k) * M_STRIDE;
      tables.set(
        [
          stats.speed,
          stats.hp,
          stats.armour.front,
          stats.armour.side,
          stats.armour.rear,
          stats.armour.top,
          stats.armour.heat,
          stats.sight,
          stats.signature,
          flag(stats.air),
          flag(stats.captures),
          stats.seats,
          stats.radius,
          stats.spacing,
          flag(stats.stabilized),
          stats.eye,
          stats.height,
          Math.min(MAX_WEAPONS, stats.weapons.length),
        ],
        at,
      );
      tables[at + M.rides] = flag(stats.rides);
      tables[at + M.cost] = stats.cost;
      stats.weapons.slice(0, MAX_WEAPONS).forEach((weapon, w) => {
        let index = weapons.indexOf(weapon);
        if (index < 0) {
          index = weapons.push(weapon) - 1;
          if (index >= MAX_WEAPON_KINDS) throw new Error(`At most ${MAX_WEAPON_KINDS} kinds of weapon on the GPU`);
          tables.set(
            [
              WEAPON_CLASS[weapon.class],
              weapon.range,
              weapon.minRange,
              weapon.pen,
              weapon.damage,
              weapon.reload,
              finite(weapon.ammo),
              weapon.speed,
              GUIDANCE[weapon.guidance],
              flag(weapon.topAttack),
              flag(weapon.air),
              flag(weapon.ground),
              flag(weapon.indirect),
              weapon.splash,
              weapon.accuracy,
              weapon.halfRange,
            ],
            WEAPONS_AT + index * W_STRIDE,
          );
        }
        tables[at + M.weapon0 + w] = index;
      });
    }),
  );
  return tables;
}

/** A map: its heights, blocks, zones, and the ground's flow fields to its zones (the simulator's own, `nav.ts`). */
export function packMap(map: LiteMap, into: Float32Array, at: number) {
  into.set(map.heights.length === HEIGHT_POINTS * HEIGHT_POINTS ? map.heights : new Float32Array(HEIGHT_POINTS * HEIGHT_POINTS), at + MAP.heights);
  const buildings = map.buildings.slice(0, MAX_BUILDINGS);
  into[at + MAP.buildingCount] = buildings.length;
  buildings.forEach((b, index) => into.set([b.x0, b.z0, b.x1, b.z1, b.height, b.base], at + MAP.buildings + index * 6));
  map.zones.slice(0, MAP_ZONES).forEach((zone, index) => into.set([zone.x, zone.z, zone.r], at + MAP.zones + index * 3));
  const nav = navFor(map);
  for (let cell = 0; cell < CELLS * CELLS; cell += 1) into[at + MAP.blocked + cell] = nav.blocked[cell]!;
  map.zones.slice(0, MAP_ZONES).forEach((zone, index) => {
    const dist = fieldTo(nav, zone.x, zone.z).dist;
    const base = at + MAP.fields + index * CELLS * CELLS;
    for (let cell = 0; cell < dist.length; cell += 1) into[base + cell] = finite(dist[cell]!);
  });
}

/** A battle's world as it starts (the simulator's own `createWorld`: the same spawn, map and zones). */
export const startWorld = (config: LiteConfig, rewards: RewardWeights, job: BattleJob): World =>
  createWorld({ mapSeed: job.mapSeed, seed: job.seed, duration: config.duration, blue: config.blue, red: config.opponent === "none" ? null : config.blue, rewards, fog: config.fog, army: armyWith(config.units), economy: config.economy });

/** A battle's start in `state` and `marks`. */
export function packBattle(world: World, mapIndex: number, paramsAt: number, hasCommander: boolean, state: Float32Array, stateAt: number, marks: Uint32Array, marksAt: number, seed: number, rivalsAt = -1) {
  if (world.units.length > MAX_UNITS) throw new Error(`At most ${MAX_UNITS} units in a battle on the GPU`);
  const header = [mapIndex, paramsAt, world.duration, flag(world.fog), world.units.length, world.units.filter((unit) => unit.side === "blue").length];
  state.set(header, stateAt);
  REWARD_KEYS.forEach((key, index) => (state[stateAt + H.rewards + index] = world.rewards[key]));
  world.zones.slice(0, MAP_ZONES).forEach((zone, index) => {
    state[stateAt + H.zones + index * 2] = zone.owner === "blue" ? 1 : zone.owner === "red" ? 2 : 0;
    state[stateAt + H.zones + index * 2 + 1] = zone.progress;
  });
  (["blue", "red"] as const).forEach((side, s) =>
    world.orders[side].forEach((order, k) => {
      state[stateAt + H.orders + s * 10 + k * 2] = order.zone;
      state[stateAt + H.orders + s * 10 + k * 2 + 1] = order.stance;
    }),
  );
  state[stateAt + H.commander] = flag(hasCommander);
  state[stateAt + H.rivals] = rivalsAt;
  state[stateAt + H.economy] = flag(world.economy);
  state[stateAt + H.creditsBlue] = world.credits.blue;
  state[stateAt + H.creditsRed] = world.credits.red;
  state[stateAt + H.rosterBlue] = world.roster.blue;
  state[stateAt + H.rosterRed] = world.roster.red;
  world.units.forEach((unit, index) => {
    const at = stateAt + UNITS_AT + index * U_STRIDE;
    state.set([unit.x, unit.z, unit.px, unit.pz, unit.heading, unit.hp], at);
    unit.reloads.forEach((value, w) => (state[at + U.reload + w] = value));
    unit.ammo.forEach((value, w) => (state[at + U.ammo + w] = finite(value)));
    state.set([unit.aboard, flag(unit.alive), unit.mx, unit.mz, unit.moved, finite(unit.sinceFired), unit.reward, unit.side === "blue" ? 0 : 1, KINDS.indexOf(unit.kind), unit.slot, (unit.side === "blue" ? 0 : 1) * KINDS.length + KINDS.indexOf(unit.kind)], at + U.aboard);
    state[at + U.reserve] = flag(unit.reserve);
    (["blue", "red"] as const).forEach((side, s) => (marks[marksAt + KNOWN_AT + s * MAX_UNITS + index] = world.known[side][index]!));
    // each unit its own random stream (the CPU has one for the battle: a GPU battle is the same battle, not the same dice)
    marks[marksAt + RNG_AT + index] = (Math.imul(seed ^ 0x9e3779b9, 2654435761) + Math.imul(index + 1, 40503)) >>> 0;
  });
}

/** Where each blue slot's network starts in a battle's networks (units', the reinforcements' (one per kind), then the commander's). */
export function slotOffsets(blue: number, hidden: number): number[] {
  const unit = paramCount(hidden, UNIT_NET);
  return [...Array.from({ length: blue + KINDS.length }, (_, slot) => slot * unit), (blue + KINDS.length) * unit];
}

/** A battle's result, read from `state` the way `result()` reads a world. */
export function readResult(state: Float32Array, at: number): BattleResult {
  const count = state[at + H.units]!;
  const alive = { blue: 0, red: 0 };
  const start = { blue: 0, red: 0 };
  // by slot: the roster's units', then the reinforcements' (all those bought of a kind), then the commander's
  const rewards = new Array<number>(state[at + H.rosterBlue]! + KINDS.length).fill(0);
  for (let index = 0; index < count; index += 1) {
    const unit = at + UNITS_AT + index * U_STRIDE;
    const side = state[unit + U.side] === 0 ? "blue" : "red";
    if (state[unit + U.reserve]! > 0.5) continue;
    start[side] += 1;
    if (state[unit + U.alive]! > 0.5) alive[side] += 1;
    const slot = state[unit + U.slot]!;
    if (side === "blue" && slot >= 0) rewards[slot] = rewards[slot]! + state[unit + U.reward]!;
  }
  rewards.push(state[at + H.commanderBlue]!);
  const zones = { blue: 0, red: 0 };
  for (let zone = 0; zone < MAP_ZONES; zone += 1) {
    const owner = state[at + H.zones + zone * 2];
    if (owner === 1) zones.blue += 1;
    else if (owner === 2) zones.red += 1;
  }
  return {
    score: { blue: state[at + H.scoreBlue]!, red: state[at + H.scoreRed]! },
    zones,
    alive,
    start,
    rewards,
    time: state[at + H.time]!,
  };
}
