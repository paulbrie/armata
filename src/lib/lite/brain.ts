import { closestPoint, FIELD, gaussian } from "./map";
import { enemyOf, freeTransport, onField, pickTarget, sees, type Action, type Unit, type World } from "./sim";
import { STATS } from "./units";

/**
 * #469, one unit's network: what it sees (`FEATURES`, all from its own point, in metres / 100) → one tanh hidden
 * layer → four outputs: where to move (x, z: its length is the throttle), ride (> 0: board a transport near it, or
 * stay aboard) and hold (> 0: stand still this step, whatever the move says). Each blue unit has its own; the weights are one flat array (`paramCount`).
 */

export const FEATURES = [
  "bias",
  "hp",
  "aboard",
  "time",
  ...[1, 2, 3].flatMap((rank) => [`zone${rank} dx`, `zone${rank} dz`, `zone${rank} distance`, `zone${rank} owner`, `zone${rank} progress`]),
  "enemy dx",
  "enemy dz",
  "enemy distance",
  "enemy flies",
  "enemies near",
  "friend dx",
  "friend dz",
  "friend distance",
  "friends close",
  "transport dx",
  "transport dz",
  "transport distance",
  "building dx",
  "building dz",
  "building distance",
  "last mx",
  "last mz",
  // #469: how many enemies it sees itself (/ 5); networks from before get a 0 weight for it (`upgradeParams`)
  "enemies in sight",
  // #469: 1 when its side sees an enemy it could hit from where it stands (artillery: so it learns to stop and fire)
  "target in range",
] as const;

export const INPUTS = FEATURES.length;
/** move east, move north, ride, hold (#469: > 0 stands still this step, to fire: artillery only fires standing still) */
export const OUTPUTS = 4;
export const HIDDEN_SIZES = [8, 16, 32] as const;

/** Weights then biases: input → hidden (the bias input is the first feature), hidden (+1 bias) → output. */
export const paramCount = (hidden: number) => INPUTS * hidden + (hidden + 1) * OUTPUTS;

const SCALE = 100;
/** what "nothing there" reads as: far away, no direction */
const FAR = 2;

/** Fills `out` (length INPUTS) with what `unit` sees now. */
export function features(world: World, unit: Unit, out: Float32Array) {
  let index = 0;
  const put = (value: number) => {
    out[index] = value;
    index += 1;
  };
  const sign = unit.side === "blue" ? 1 : -1;
  put(1);
  put(unit.hp / STATS[unit.kind].hp);
  put(unit.aboard >= 0 ? 1 : 0);
  put(world.time / world.duration);
  // the zones, nearest first; owner and progress from its own side's view (+1: ours)
  const zones = [...world.zones].sort((a, b) => Math.hypot(a.x - unit.x, a.z - unit.z) - Math.hypot(b.x - unit.x, b.z - unit.z));
  for (const zone of zones) {
    put((zone.x - unit.x) / SCALE);
    put((zone.z - unit.z) / SCALE);
    put(Math.hypot(zone.x - unit.x, zone.z - unit.z) / SCALE);
    put(zone.owner ? (zone.owner === unit.side ? 1 : -1) : 0);
    put(zone.progress * sign);
  }

  const enemy = enemyOf(unit.side);
  let nearestEnemy: Unit | null = null;
  let enemyD = Infinity;
  let enemiesNear = 0;
  let nearestFriend: Unit | null = null;
  let friendD = Infinity;
  let friendsClose = 0;
  for (const other of world.units) {
    if (other === unit || !onField(other)) continue;
    // fog of war: an enemy its side doesn't see isn't there for it
    if (other.side === enemy && !sees(world, unit.side, other)) continue;
    const d = Math.hypot(other.x - unit.x, other.z - unit.z);
    if (other.side === enemy) {
      if (d < 60) enemiesNear += 1;
      if (d < enemyD) {
        nearestEnemy = other;
        enemyD = d;
      }
    } else {
      // too close together: one shell gets both
      if (d < 15) friendsClose += 1;
      if (d < friendD) {
        nearestFriend = other;
        friendD = d;
      }
    }
  }
  const relative = (other: Unit | null, d: number) => {
    if (!other) {
      put(0);
      put(0);
      put(FAR);
      return;
    }
    put((other.x - unit.x) / SCALE);
    put((other.z - unit.z) / SCALE);
    put(Math.min(d / SCALE, FAR));
  };
  relative(nearestEnemy, enemyD);
  put(nearestEnemy && STATS[nearestEnemy.kind].air ? 1 : 0);
  put(enemiesNear / 10);
  relative(nearestFriend, friendD);
  put(friendsClose / 5);
  const transport = unit.kind === "infantry" ? freeTransport(world, unit, FIELD) : null;
  relative(transport, transport ? Math.hypot(transport.x - unit.x, transport.z - unit.z) : Infinity);

  let nearestBuilding: [number, number] | null = null;
  let buildingD = Infinity;
  for (const building of world.map.buildings) {
    const [px, pz] = closestPoint(building, unit.x, unit.z);
    const d = Math.hypot(px - unit.x, pz - unit.z);
    if (d < buildingD) {
      nearestBuilding = [px, pz];
      buildingD = d;
    }
  }
  if (nearestBuilding) {
    put((nearestBuilding[0] - unit.x) / SCALE);
    put((nearestBuilding[1] - unit.z) / SCALE);
    put(Math.min(buildingD / SCALE, FAR));
  } else {
    put(0);
    put(0);
    put(FAR);
  }
  put(unit.mx);
  put(unit.mz);
  put(world.sight[unit.id]! / 5);
  put(pickTarget(world, unit) ? 1 : 0);
}

/**
 * Weights kept from a network with fewer inputs or outputs (both are only ever added at the end) made to fit these:
 * the new inputs' weights 0, the new outputs' weights and bias 0 (tanh(0) = 0: "hold" stays off), so it plays as it
 * did until training finds them. Null if they fit no smaller network.
 */
export function upgradeParams(params: readonly number[], hidden: number): number[] | null {
  if (params.length === paramCount(hidden)) return [...params];
  for (let outputs = OUTPUTS; outputs >= 1; outputs -= 1) {
    const inputs = (params.length - (hidden + 1) * outputs) / hidden;
    if (!Number.isInteger(inputs) || inputs < 1 || inputs > INPUTS) continue;
    const upgraded: number[] = [];
    for (let h = 0; h < hidden; h += 1) {
      upgraded.push(...params.slice(h * inputs, (h + 1) * inputs));
      for (let i = inputs; i < INPUTS; i += 1) upgraded.push(0);
    }
    upgraded.push(...params.slice(inputs * hidden));
    for (let o = outputs; o < OUTPUTS; o += 1) for (let h = 0; h <= hidden; h += 1) upgraded.push(0);
    return upgraded;
  }
  return null;
}

/** The outputs for `input` (scratch: a hidden-sized buffer, to allocate nothing per step). */
export function forward(params: Float32Array, hidden: number, input: Float32Array, scratch: Float32Array, out: Float32Array) {
  for (let h = 0; h < hidden; h += 1) {
    let sum = 0;
    const row = h * INPUTS;
    for (let i = 0; i < INPUTS; i += 1) sum += params[row + i]! * input[i]!;
    scratch[h] = Math.tanh(sum);
  }
  const base = INPUTS * hidden;
  for (let o = 0; o < OUTPUTS; o += 1) {
    const row = base + o * (hidden + 1);
    let sum = params[row + hidden]!;
    for (let h = 0; h < hidden; h += 1) sum += params[row + h]! * scratch[h]!;
    out[o] = Math.tanh(sum);
  }
}

/** Fresh weights: small, so a new unit drifts rather than charges. */
export function initParams(hidden: number, random: () => number): Float32Array {
  const params = new Float32Array(paramCount(hidden));
  const inputScale = 1 / Math.sqrt(INPUTS);
  for (let i = 0; i < INPUTS * hidden; i += 1) params[i] = gaussian(random) * inputScale;
  for (let i = INPUTS * hidden; i < params.length; i += 1) params[i] = gaussian(random) * 0.1;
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
    return { mx: out[0]!, mz: out[1]!, ride: out[2]!, hold: out[3]! };
  };
}
