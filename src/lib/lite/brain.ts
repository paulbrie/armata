import { FIELD, gaussian } from "./map";
import { altitude, enemyOf, freeTransport, goalOf, onField, orderOf, pickTarget, sees, statsOf, viewOf, wayFor, type Action, type Unit, type World } from "./sim";

/**
 * #469, one unit's network: what it sees (`FEATURES`, all from its own point, in km) → one tanh hidden
 * layer → four outputs. It no longer steers (#469): its commander's order says where to go, the simulator finds the
 * way (`nav.ts`), and the network says how: go (along its way: > 0 on, < 0 back), engage (> 0 towards the nearest
 * enemy its side sees, < 0 away), ride (> 0: board a transport near it, or stay aboard) and hold (> 0: stand still
 * this step, to fire). Each blue unit has its own; the weights are one flat array (`paramCount`).
 */

export const FEATURES = [
  "bias",
  "hp",
  "aboard",
  "time",
  "reloading",
  // its order: only a point to go to (the way there, which the simulator finds, and how far) and the stance; nothing of zones
  "way dx",
  "way dz",
  "way distance",
  "stance",
  "enemy dx",
  "enemy dz",
  "enemy distance",
  "enemy flies",
  "enemies near",
  "friends close",
  "transport dx",
  "transport dz",
  "transport distance",
  // how many enemies it sees itself (/ 5)
  "enemies in sight",
  // 1 when its side sees an enemy it could hit from where it stands (a howitzer: so it learns to stop and fire)
  "target in range",
  // #470: the ground (its height, the nearest enemy's above it, in 50 m), whether that enemy sees only its turret
  // (hull down), whether one of its weapons goes through that enemy's front, the missiles it has left
  "height",
  "enemy above",
  "hull down",
  "can hurt it",
  "missiles left",
] as const;

/** A network's size: inputs and outputs (the hidden layer is the settings'). */
export interface NetShape {
  inputs: number;
  outputs: number;
  /** Last shape before widening both layers (avoids ambiguous 8-hidden layouts). */
  legacy?: NetShape;
}

export const INPUTS = FEATURES.length;
export const OUTPUT_NAMES = ["go", "engage", "ride", "hold"] as const;
export const OUTPUTS = OUTPUT_NAMES.length;
export const UNIT_NET: NetShape = { inputs: INPUTS, outputs: OUTPUTS };
export const HIDDEN_SIZES = [8, 16, 32] as const;

/** Weights then biases: input → hidden (the bias input is the first feature), hidden (+1 bias) → output. */
export const paramCount = (hidden: number, shape: NetShape = UNIT_NET) => shape.inputs * hidden + (hidden + 1) * shape.outputs;

const SCALE = 1000;
/** heights in this many metres */
const HEIGHT_SCALE = 50;
/** what "nothing there" reads as: far away, no direction */
const FAR = 2;

/** Fills `out` (length INPUTS) with what `unit` sees now. */
export function features(world: World, unit: Unit, out: Float32Array) {
  let index = 0;
  const put = (value: number) => {
    out[index] = value;
    index += 1;
  };
  const stats = statsOf(unit);
  put(1);
  put(unit.hp / stats.hp);
  put(unit.aboard >= 0 ? 1 : 0);
  put(world.time / world.duration);
  put(stats.weapons[0] ? unit.reloads[0]! / stats.weapons[0].reload : 0);

  const order = orderOf(world, unit);
  const goal = goalOf(world, unit);
  const way = wayFor(world, unit, goal.x, goal.z);
  // red sees the field mirrored front to back (#474, self-play: a network trained as blue plays red as it would blue)
  const ahead = unit.side === "red" ? -1 : 1;
  put(way.dx);
  put(ahead * way.dz);
  put(Math.min(way.distance / SCALE, FAR));
  put(order.stance);

  const enemy = enemyOf(unit.side);
  let nearestEnemy: Unit | null = null;
  let enemyD = Infinity;
  let enemiesNear = 0;
  let friendsClose = 0;
  for (const other of world.units) {
    if (other === unit || !onField(other)) continue;
    // fog of war: an enemy its side doesn't see isn't there for it
    if (other.side === enemy && !sees(world, unit.side, other)) continue;
    const d = Math.hypot(other.x - unit.x, other.z - unit.z);
    if (other.side === enemy) {
      if (d < 600) enemiesNear += 1;
      if (d < enemyD) {
        nearestEnemy = other;
        enemyD = d;
      }
    } else if (d < 60) friendsClose += 1; // too close together: one shell gets both
  }
  const relative = (other: Unit | null, d: number) => {
    if (!other) {
      put(0);
      put(0);
      put(FAR);
      return;
    }
    put((other.x - unit.x) / SCALE);
    put((ahead * (other.z - unit.z)) / SCALE);
    put(Math.min(d / SCALE, FAR));
  };
  relative(nearestEnemy, enemyD);
  put(nearestEnemy && statsOf(nearestEnemy).air ? 1 : 0);
  put(enemiesNear / 10);
  put(friendsClose / 5);
  const transport = stats.rides ? freeTransport(world, unit, FIELD) : null;
  relative(transport, transport ? Math.hypot(transport.x - unit.x, transport.z - unit.z) : Infinity);
  put(world.sight[unit.id]! / 5);
  put(pickTarget(world, unit) ? 1 : 0);
  const here = altitude(world, unit);
  put(here / HEIGHT_SCALE);
  put(nearestEnemy ? (altitude(world, nearestEnemy) - here) / HEIGHT_SCALE : 0);
  put(nearestEnemy && viewOf(world, nearestEnemy, unit) === 1 ? 1 : 0);
  const front = nearestEnemy ? statsOf(nearestEnemy).armour.front : 0;
  put(nearestEnemy && stats.weapons.some((weapon, w) => unit.ammo[w]! > 0 && weapon.pen >= front * (weapon.class === "heat" ? statsOf(nearestEnemy).armour.heat : 1)) ? 1 : 0);
  let missiles = 0;
  let carried = 0;
  stats.weapons.forEach((weapon, w) => {
    if (weapon.guidance === "none" || !Number.isFinite(weapon.ammo)) return;
    missiles += unit.ammo[w]!;
    carried += weapon.ammo;
  });
  put(carried ? missiles / carried : 0);
}

/** The nearest enemy `unit`'s side sees, or null (where "engage" sends it, or from where it backs off). */
export function nearestSeenEnemy(world: World, unit: Unit): Unit | null {
  let best: Unit | null = null;
  let bestD = Infinity;
  for (const other of world.units) {
    if (other.side === unit.side || !onField(other) || !sees(world, unit.side, other)) continue;
    const d = Math.hypot(other.x - unit.x, other.z - unit.z);
    if (d < bestD) {
      best = other;
      bestD = d;
    }
  }
  return best;
}

/** A unit's outputs made a move: `go` along its way, plus `engage` towards (or away from) the nearest enemy seen. */
export function actionOf(world: World, unit: Unit, out: ArrayLike<number>): Action {
  const [go, engage, ride, hold] = [out[0]!, out[1]!, out[2]!, out[3]!];
  const goal = goalOf(world, unit);
  const way = wayFor(world, unit, goal.x, goal.z);
  let mx = go * way.dx;
  let mz = go * way.dz;
  const enemy = nearestSeenEnemy(world, unit);
  if (enemy) {
    const d = Math.hypot(enemy.x - unit.x, enemy.z - unit.z);
    if (d > 1e-6) {
      mx += (engage * (enemy.x - unit.x)) / d;
      mz += (engage * (enemy.z - unit.z)) / d;
    }
  }
  return { mx, mz, ride, hold };
}

/**
 * Weights kept from a network with fewer inputs or outputs (both are only ever added at the end) made to fit these:
 * the new inputs' weights 0, the new outputs' weights and bias 0 (tanh(0) = 0), so it plays as it did until training
 * finds them. Null if they fit no smaller network.
 */
export function upgradeParams(params: readonly number[], hidden: number, shape: NetShape = UNIT_NET): number[] | null {
  if (params.length === paramCount(hidden, shape)) return [...params];
  const source = shape.legacy && params.length <= paramCount(hidden, shape.legacy) ? shape.legacy : shape;
  for (let outputs = source.outputs; outputs >= 1; outputs -= 1) {
    const inputs = (params.length - (hidden + 1) * outputs) / hidden;
    if (!Number.isInteger(inputs) || inputs < 1 || inputs > source.inputs) continue;
    const upgraded: number[] = [];
    for (let h = 0; h < hidden; h += 1) {
      upgraded.push(...params.slice(h * inputs, (h + 1) * inputs));
      for (let i = inputs; i < shape.inputs; i += 1) upgraded.push(0);
    }
    upgraded.push(...params.slice(inputs * hidden));
    for (let o = outputs; o < shape.outputs; o += 1) for (let h = 0; h <= hidden; h += 1) upgraded.push(0);
    return upgraded;
  }
  return null;
}

/** The outputs for `input` (its length the inputs, `out`'s the outputs; scratch: a hidden-sized buffer, to allocate nothing per step). */
export function forward(params: Float32Array, hidden: number, input: Float32Array, scratch: Float32Array, out: Float32Array) {
  const inputs = input.length;
  for (let h = 0; h < hidden; h += 1) {
    let sum = 0;
    const row = h * inputs;
    for (let i = 0; i < inputs; i += 1) sum += params[row + i]! * input[i]!;
    scratch[h] = Math.tanh(sum);
  }
  const base = inputs * hidden;
  for (let o = 0; o < out.length; o += 1) {
    const row = base + o * (hidden + 1);
    let sum = params[row + hidden]!;
    for (let h = 0; h < hidden; h += 1) sum += params[row + h]! * scratch[h]!;
    out[o] = Math.tanh(sum);
  }
}

/** Fresh weights: small, so a new unit drifts rather than charges. */
export function initParams(hidden: number, random: () => number, shape: NetShape = UNIT_NET): Float32Array {
  const params = new Float32Array(paramCount(hidden, shape));
  const inputScale = 1 / Math.sqrt(shape.inputs);
  for (let i = 0; i < shape.inputs * hidden; i += 1) params[i] = gaussian(random) * inputScale;
  for (let i = shape.inputs * hidden; i < params.length; i += 1) params[i] = gaussian(random) * 0.1;
  return params;
}

/** A unit's network decides (the buffers are reused from call to call). */
export function createBrainRunner(hidden: number) {
  const input = new Float32Array(INPUTS);
  const scratch = new Float32Array(hidden);
  const out = new Float32Array(OUTPUTS);
  return (world: World, unit: Unit, params: Float32Array): Action => {
    features(world, unit, input);
    forward(params, hidden, input, scratch, out);
    return actionOf(world, unit, out);
  };
}
