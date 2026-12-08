import { forward, type NetShape } from "./brain";
import { DT, enemyOf, onField, sees, type Order, type World } from "./sim";
import { KINDS, STATS, type Side } from "./units";

/**
 * #469, a side's commander: one network over the whole battle as its side sees it (fog of war), every few seconds an
 * order for each kind of unit: which zone to go to (the highest of its three scores) and a stance, −1 survival … +1
 * attack (tanh). Units weigh what they earn by it (`sim.ts`) and see it among their inputs; the simulator finds them
 * the way. Its own reward is the battle's: enemies destroyed, its own lost, zones held (`teamKill`, `teamLoss`,
 * `teamZone`).
 */

/** Seconds between a commander's orders */
export const COMMAND_EVERY_S = 5;
export const COMMAND_STEPS = Math.round(COMMAND_EVERY_S / DT);

/** The zones, west to east (the map places one in each third of its width). */
export const ZONE_NAMES = ["west", "middle", "east"] as const;

export const COMMANDER_FEATURES = [
  "bias",
  "time",
  ...ZONE_NAMES.flatMap((zone) => [`${zone} owner`, `${zone} progress`, `${zone} ours in it`, `${zone} enemies near`, `${zone} distance`]),
  ...KINDS.map((kind) => `${kind}s left`),
  ...KINDS.map((kind) => `${kind}s seen`),
  "enemies seen",
  "enemies destroyed",
  "our hp",
] as const;

export const COMMANDER_OUTPUT_NAMES = KINDS.flatMap((kind) => [...ZONE_NAMES.map((zone) => `${kind} → ${zone}`), `${kind} stance`]);
export const COMMANDER_NET: NetShape = { inputs: COMMANDER_FEATURES.length, outputs: COMMANDER_OUTPUT_NAMES.length };

const SCALE = 100;

/** Fills `out` (length COMMANDER_NET.inputs) with the battle as `side` sees it. */
export function commanderFeatures(world: World, side: Side, out: Float32Array) {
  let index = 0;
  const put = (value: number) => {
    out[index] = value;
    index += 1;
  };
  const sign = side === "blue" ? 1 : -1;
  const enemy = enemyOf(side);
  const ours = world.units.filter((unit) => unit.side === side);
  const theirs = world.units.filter((unit) => unit.side === enemy);
  const seen = theirs.filter((unit) => onField(unit) && sees(world, side, unit));
  const standing = ours.filter(onField);
  const cx = standing.reduce((sum, unit) => sum + unit.x, 0) / Math.max(1, standing.length);
  const cz = standing.reduce((sum, unit) => sum + unit.z, 0) / Math.max(1, standing.length);

  put(1);
  put(world.time / world.duration);
  for (let z = 0; z < ZONE_NAMES.length; z += 1) {
    const zone = world.zones[z];
    if (!zone) {
      for (let i = 0; i < 5; i += 1) put(0);
      continue;
    }
    put(zone.owner ? (zone.owner === side ? 1 : -1) : 0);
    put(zone.progress * sign);
    put(standing.filter((unit) => STATS[unit.kind].captures && Math.hypot(unit.x - zone.x, unit.z - zone.z) <= zone.r).length / 5);
    put(seen.filter((unit) => Math.hypot(unit.x - zone.x, unit.z - zone.z) <= zone.r + 25).length / 5);
    put(standing.length ? Math.hypot(zone.x - cx, zone.z - cz) / SCALE : 2);
  }
  for (const kind of KINDS) {
    const all = ours.filter((unit) => unit.kind === kind);
    put(all.length ? all.filter((unit) => unit.alive).length / all.length : 0);
  }
  for (const kind of KINDS) put(seen.filter((unit) => unit.kind === kind).length / 5);
  put(seen.length / 10);
  put(theirs.length ? theirs.filter((unit) => !unit.alive).length / theirs.length : 0);
  const hp = ours.reduce((sum, unit) => sum + Math.max(0, unit.hp), 0);
  const full = ours.reduce((sum, unit) => sum + STATS[unit.kind].hp, 0);
  put(full ? hp / full : 0);
}

/** The commander's outputs as orders, by kind: the zone with the highest score, the stance as it is. */
export function ordersOf(out: ArrayLike<number>, zones: number = ZONE_NAMES.length): Order[] {
  const per = ZONE_NAMES.length + 1;
  return KINDS.map((_, k) => {
    let zone = 0;
    for (let z = 1; z < Math.min(zones, ZONE_NAMES.length); z += 1) if (out[k * per + z]! > out[k * per + zone]!) zone = z;
    return { zone, stance: out[k * per + ZONE_NAMES.length]! };
  });
}

/** A commander's network decides (the buffers reused from call to call): its side's orders, and what led to them. */
export function createCommanderRunner(hidden: number) {
  const input = new Float32Array(COMMANDER_NET.inputs);
  const scratch = new Float32Array(hidden);
  const out = new Float32Array(COMMANDER_NET.outputs);
  return (world: World, side: Side, params: Float32Array): Order[] => {
    commanderFeatures(world, side, input);
    forward(params, hidden, input, scratch, out);
    return ordersOf(out, world.zones.length);
  };
}

/** Whether this step is one where commanders give their orders (the first, then every COMMAND_EVERY_S). */
export const commandsNow = (world: World) => Math.round(world.time / DT) % COMMAND_STEPS === 0;
