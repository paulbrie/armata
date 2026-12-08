import { BOARD_REACH, enemyOf, statsOf, freeTransport, onField, pickTarget, sees, targetZone, wayFor, type Action, type Unit, type World } from "./sim";

/**
 * #469, the lite opponent: plain rules, for either side (#470: East's, by default). Everyone heads for the nearest zone its side doesn't hold
 * and stops in it; infantry boards the transport at the start and gets off at the zone; the helicopter hunts the
 * nearest enemy within 1.5 km and hovers to fire; the guns stay back and stop to fire. The way round buildings is the simulator's
 * (`nav.ts`), as for blue. Under fog of war it knows only what its side sees, as blue's networks do.
 */

const STOP: Action = { mx: 0, mz: 0, ride: 0 };

function toward(world: World, unit: Unit, x: number, z: number, ride = 0): Action {
  const way = wayFor(world, unit, x, z);
  return { mx: way.dx, mz: way.dz, ride };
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
  // whatever rides (#473) boards at the start and gets off at the zone; whatever carries waits for it to get on
  const stats = statsOf(unit);
  if (stats.rides) {
    if (unit.aboard >= 0) return { mx: 0, mz: 0, ride: toZone < zone.r ? -1 : 1 };
    if (world.time < 3 && freeTransport(world, unit, BOARD_REACH)) return { mx: 0, mz: 0, ride: 1 };
  }
  if (stats.seats > 0 && world.time < 3) return STOP;
  switch (unit.kind) {
    case "infantry":
      return inside ? STOP : toward(world, unit, zone.x, zone.z, -1);
    case "helicopter": {
      // it hovers and fires from as far as its missiles reach; it closes in on what it sees within 1.5 km
      if (pickTarget(world, unit)) return STOP;
      const enemy = nearestEnemy(world, unit);
      if (enemy && (statsOf(enemy).air || Math.hypot(enemy.x - unit.x, enemy.z - unit.z) < 1500)) return toward(world, unit, enemy.x, enemy.z);
      return inside ? STOP : toward(world, unit, zone.x, zone.z);
    }
    case "artillery":
      // the guns stay back: they reach the whole field
      if (pickTarget(world, unit) || toZone < 900) return STOP;
      return toward(world, unit, zone.x, zone.z);
    default:
      return inside ? STOP : toward(world, unit, zone.x, zone.z);
  }
}
