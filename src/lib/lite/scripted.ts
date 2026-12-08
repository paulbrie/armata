import { insideBuilding } from "./map";
import { BOARD_REACH, DT, enemyOf, freeTransport, onField, pickTarget, sees, targetZone, type Action, type Unit, type World } from "./sim";
import { STATS } from "./units";

/**
 * #469, the lite opponent: plain rules, for either side. Everyone heads for the nearest zone its side doesn't hold
 * and stops in it; infantry boards the transport at the start and gets off at the zone; the helicopter hunts the
 * nearest enemy; artillery stops as soon as it has something in range. A unit stuck on a wall goes round it. Under
 * fog of war it knows only what its side sees, as blue's networks do.
 */

const STOP: Action = { mx: 0, mz: 0, ride: 0 };

function toward(world: World, unit: Unit, x: number, z: number, ride = 0): Action {
  const dx = x - unit.x;
  const dz = z - unit.z;
  const length = Math.hypot(dx, dz);
  if (length < 0.5) return { mx: 0, mz: 0, ride };
  if (unit.detour > 0) {
    unit.detour -= DT;
    return { mx: unit.detourX, mz: unit.detourZ, ride };
  }
  const mx = dx / length;
  const mz = dz / length;
  // blocked straight ahead: sidestep along the wall for a couple of seconds, on the side nearer the goal
  const stats = STATS[unit.kind];
  const ahead = stats.speed * DT * 2;
  if (!stats.air && insideBuilding(world.map, unit.x + mx * ahead, unit.z + mz * ahead, stats.radius)) {
    const left: [number, number] = [-mz, mx];
    const right: [number, number] = [mz, -mx];
    const leftFree = !insideBuilding(world.map, unit.x + left[0] * ahead, unit.z + left[1] * ahead, stats.radius);
    const [sx, sz] = leftFree ? left : right;
    unit.detour = 2;
    unit.detourX = sx;
    unit.detourZ = sz;
    return { mx: sx, mz: sz, ride };
  }
  return { mx, mz, ride };
}

function nearestEnemy(world: World, unit: Unit): Unit | null {
  let best: Unit | null = null;
  let bestD = Infinity;
  const enemy = enemyOf(unit.side);
  for (const other of world.units) {
    if (other.side !== enemy || !onField(other) || !sees(world, unit.side, other)) continue;
    const d = Math.hypot(other.x - unit.x, other.z - unit.z);
    if (d < bestD) {
      best = other;
      bestD = d;
    }
  }
  return best;
}

export function scriptedAction(world: World, unit: Unit): Action {
  if (!unit.alive) return STOP;
  const zone = targetZone(world, unit.side, unit.x, unit.z);
  const toZone = Math.hypot(zone.x - unit.x, zone.z - unit.z);
  const inside = toZone < zone.r * 0.5;
  switch (unit.kind) {
    case "infantry": {
      if (unit.aboard >= 0) return { mx: 0, mz: 0, ride: toZone < zone.r ? -1 : 1 };
      if (world.time < 3 && freeTransport(world, unit, BOARD_REACH)) return { mx: 0, mz: 0, ride: 1 };
      return inside ? STOP : toward(world, unit, zone.x, zone.z, -1);
    }
    case "helicopter": {
      const enemy = nearestEnemy(world, unit);
      if (enemy) {
        const d = Math.hypot(enemy.x - unit.x, enemy.z - unit.z);
        if (d < STATS.helicopter.range * 0.8 && pickTarget(world, unit)) return STOP;
        if (STATS[enemy.kind].air || d < 120) return toward(world, unit, enemy.x, enemy.z);
      }
      return inside ? STOP : toward(world, unit, zone.x, zone.z);
    }
    case "artillery":
      if (pickTarget(world, unit) || toZone < 60) return STOP;
      return toward(world, unit, zone.x, zone.z);
    case "transport": {
      // wait for the infantry to get on first
      if (world.time < 3) return STOP;
      return inside ? STOP : toward(world, unit, zone.x, zone.z);
    }
    default:
      return inside ? STOP : toward(world, unit, zone.x, zone.z);
  }
}
