/**
 * #469, the lite field: 200 m square, 10 buildings, 3 zones to take, blue starting along the south edge and red
 * along the north one. A map is a seed: the same seed, the same field.
 */

export const FIELD = 200;
export const BUILDINGS = 10;
export const ZONES = 3;
export const ZONE_RADIUS = 12;

/** An axis-aligned block: x from x0 to x1, z from z0 to z1 (metres), `height` tall. */
export interface Building {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  height: number;
}

export interface ZoneSpot {
  x: number;
  z: number;
  r: number;
}

export interface LiteMap {
  seed: number;
  buildings: Building[];
  zones: ZoneSpot[];
}

/** mulberry32: a small seeded generator, uniform in [0, 1). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A standard normal draw from a uniform generator (Box–Muller). */
export function gaussian(random: () => number): number {
  const u = 1 - random();
  const v = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const overlaps = (a: Building, b: Building, gap: number) =>
  a.x0 - gap < b.x1 && b.x0 - gap < a.x1 && a.z0 - gap < b.z1 && b.z0 - gap < a.z1;

/** The point of a building nearest to (x, z) (itself when inside). */
export function closestPoint(building: Building, x: number, z: number): [number, number] {
  return [Math.min(Math.max(x, building.x0), building.x1), Math.min(Math.max(z, building.z0), building.z1)];
}

export function makeMap(seed: number): LiteMap {
  const random = seededRandom(seed * 7919 + 17);
  // the zones: one per third of the width, somewhere in the middle band, so neither side starts on one
  const zones: ZoneSpot[] = Array.from({ length: ZONES }, (_, index) => ({
    x: Math.round(25 + index * 60 + random() * 30),
    z: Math.round(65 + random() * 70),
    r: ZONE_RADIUS,
  }));
  const buildings: Building[] = [];
  for (let attempt = 0; attempt < 2000 && buildings.length < BUILDINGS; attempt += 1) {
    const width = 8 + Math.round(random() * 14);
    const depth = 8 + Math.round(random() * 14);
    const x0 = 6 + Math.round(random() * (FIELD - 12 - width));
    const z0 = 32 + Math.round(random() * (FIELD - 64 - depth));
    const building: Building = { x0, z0, x1: x0 + width, z1: z0 + depth, height: 6 + Math.round(random() * 14) };
    // streets between buildings (6 m), none on a zone
    if (buildings.some((other) => overlaps(building, other, 6))) continue;
    if (
      zones.some((zone) => {
        const [px, pz] = closestPoint(building, zone.x, zone.z);
        return Math.hypot(px - zone.x, pz - zone.z) < zone.r + 3;
      })
    )
      continue;
    buildings.push(building);
  }
  return { seed, buildings, zones };
}

/** Whether a body of radius `pad` at (x, z) touches a building. */
export function insideBuilding(map: LiteMap, x: number, z: number, pad: number): boolean {
  for (const b of map.buildings) if (x > b.x0 - pad && x < b.x1 + pad && z > b.z0 - pad && z < b.z1 + pad) return true;
  return false;
}

/** Whether the straight line from (x0, z0) to (x1, z1) crosses a building (slab test). */
export function lineBlocked(map: LiteMap, x0: number, z0: number, x1: number, z1: number): boolean {
  const dx = x1 - x0;
  const dz = z1 - z0;
  for (const b of map.buildings) {
    let enter = 0;
    let leave = 1;
    let hit = true;
    for (const [origin, delta, low, high] of [
      [x0, dx, b.x0, b.x1],
      [z0, dz, b.z0, b.z1],
    ] as const) {
      if (Math.abs(delta) < 1e-9) {
        if (origin <= low || origin >= high) hit = false;
      } else {
        let t0 = (low - origin) / delta;
        let t1 = (high - origin) / delta;
        if (t0 > t1) [t0, t1] = [t1, t0];
        enter = Math.max(enter, t0);
        leave = Math.min(leave, t1);
      }
      if (!hit || enter >= leave) {
        hit = false;
        break;
      }
    }
    if (hit) return true;
  }
  return false;
}
