/**
 * #470, the lite field: 2 km square with hills and valleys (a height map), 10 village blocks, 3 zones to take, blue
 * (West) starting along the south edge and red (East) along the north one. A map is a seed: the same seed, the same field.
 */

export const FIELD = 2000;
export const BUILDINGS = 10;
export const ZONES = 3;
export const ZONE_RADIUS = 60;
/** the height map's squares: (FIELD / HEIGHT_CELL + 1)² heights, the ground in between bilinear */
export const HEIGHT_CELL = 25;
export const HEIGHT_POINTS = FIELD / HEIGHT_CELL + 1;
/** lines of sight are checked against the ground every this many metres */
const SIGHT_STEP = 20;

/** An axis-aligned block: x from x0 to x1, z from z0 to z1 (metres), `height` tall above `base` (the ground there). */
export interface Building {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  height: number;
  base: number;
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
  /** the ground's height (m) at each point of the HEIGHT_CELL grid, row-major (z then x); empty: flat */
  heights: Float32Array;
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

const overlaps = (a: Pick<Building, "x0" | "x1" | "z0" | "z1">, b: Pick<Building, "x0" | "x1" | "z0" | "z1">, gap: number) =>
  a.x0 - gap < b.x1 && b.x0 - gap < a.x1 && a.z0 - gap < b.z1 && b.z0 - gap < a.z1;

/** The point of a building nearest to (x, z) (itself when inside). */
export function closestPoint(building: Building, x: number, z: number): [number, number] {
  return [Math.min(Math.max(x, building.x0), building.x1), Math.min(Math.max(z, building.z0), building.z1)];
}

/** Smooth value noise: a lattice of random heights every `cell` metres, eased between. */
function valueNoise(random: () => number, cell: number) {
  const n = Math.ceil(FIELD / cell) + 2;
  const lattice = Float32Array.from({ length: n * n }, () => random() * 2 - 1);
  const ease = (t: number) => t * t * (3 - 2 * t);
  return (x: number, z: number) => {
    const gx = x / cell;
    const gz = z / cell;
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const tx = ease(gx - ix);
    const tz = ease(gz - iz);
    const at = (i: number, j: number) => lattice[Math.min(n - 1, j) * n + Math.min(n - 1, i)]!;
    const top = at(ix, iz) * (1 - tx) + at(ix + 1, iz) * tx;
    const bottom = at(ix, iz + 1) * (1 - tx) + at(ix + 1, iz + 1) * tx;
    return top * (1 - tz) + bottom * tz;
  };
}

/** The ground: rolling country (two octaves of noise) and hills between the start lines, 0 to about 90 m. */
function makeHeights(random: () => number): Float32Array {
  const broad = valueNoise(random, 500);
  const fine = valueNoise(random, 160);
  const hills = Array.from({ length: 6 + Math.floor(random() * 4) }, () => ({
    x: 100 + random() * 1800,
    z: 400 + random() * 1200,
    r: 100 + random() * 200,
    h: 20 + random() * 40,
  }));
  const heights = new Float32Array(HEIGHT_POINTS * HEIGHT_POINTS);
  let low = Infinity;
  for (let j = 0; j < HEIGHT_POINTS; j += 1)
    for (let i = 0; i < HEIGHT_POINTS; i += 1) {
      const x = i * HEIGHT_CELL;
      const z = j * HEIGHT_CELL;
      let h = 22 * broad(x, z) + 7 * fine(x, z);
      for (const hill of hills) h += hill.h * Math.exp(-((x - hill.x) ** 2 + (z - hill.z) ** 2) / (2 * hill.r * hill.r));
      heights[j * HEIGHT_POINTS + i] = h;
      low = Math.min(low, h);
    }
  for (let k = 0; k < heights.length; k += 1) heights[k] = Math.round((heights[k]! - low) * 10) / 10 || 0; // (never -0)
  return heights;
}

/** The ground's height at (x, z) (bilinear between the grid's points; 0 on a flat map). */
export function heightAt(map: LiteMap, x: number, z: number): number {
  if (map.heights.length === 0) return 0;
  const gx = Math.min(HEIGHT_POINTS - 1.000001, Math.max(0, x / HEIGHT_CELL));
  const gz = Math.min(HEIGHT_POINTS - 1.000001, Math.max(0, z / HEIGHT_CELL));
  const i = Math.floor(gx);
  const j = Math.floor(gz);
  const tx = gx - i;
  const tz = gz - j;
  const h = map.heights;
  const row = j * HEIGHT_POINTS;
  const top = h[row + i]! * (1 - tx) + h[row + i + 1]! * tx;
  const bottom = h[row + HEIGHT_POINTS + i]! * (1 - tx) + h[row + HEIGHT_POINTS + i + 1]! * tx;
  return top * (1 - tz) + bottom * tz;
}

export function makeMap(seed: number): LiteMap {
  const random = seededRandom(seed * 7919 + 17);
  // the zones: one per third of the width, somewhere in the middle band, so neither side starts on one
  const zones: ZoneSpot[] = Array.from({ length: ZONES }, (_, index) => ({
    x: Math.round(250 + index * 600 + random() * 300),
    z: Math.round(650 + random() * 700),
    r: ZONE_RADIUS,
  }));
  const heights = makeHeights(random);
  const map: LiteMap = { seed, buildings: [], zones, heights };
  // village blocks, 40 to 120 m, with 30 m streets between them, none on a zone, none in the start areas
  for (let attempt = 0; attempt < 4000 && map.buildings.length < BUILDINGS; attempt += 1) {
    const width = 40 + Math.round(random() * 80);
    const depth = 40 + Math.round(random() * 80);
    const x0 = 60 + Math.round(random() * (FIELD - 120 - width));
    const z0 = 350 + Math.round(random() * (FIELD - 700 - depth));
    const block = { x0, z0, x1: x0 + width, z1: z0 + depth };
    if (map.buildings.some((other) => overlaps(block, other, 30))) continue;
    if (
      zones.some((zone) => {
        const [px, pz] = closestPoint({ ...block, height: 0, base: 0 }, zone.x, zone.z);
        return Math.hypot(px - zone.x, pz - zone.z) < zone.r + 20;
      })
    )
      continue;
    // it stands on its lowest corner's ground (its walls go down to the slope) and rises 8 to 22 m over its highest
    const corners = [heightAt(map, block.x0, block.z0), heightAt(map, block.x1, block.z0), heightAt(map, block.x0, block.z1), heightAt(map, block.x1, block.z1)];
    const base = Math.min(...corners);
    map.buildings.push({ ...block, height: Math.round(Math.max(...corners) - base + 8 + random() * 14), base });
  }
  return map;
}

/** Whether a body of radius `pad` at (x, z) touches a building. */
export function insideBuilding(map: LiteMap, x: number, z: number, pad: number): boolean {
  for (const b of map.buildings) if (x > b.x0 - pad && x < b.x1 + pad && z > b.z0 - pad && z < b.z1 + pad) return true;
  return false;
}

/** One axis of the slab test: narrows [enter, leave] to where origin + t·delta is within [low, high]; false when empty. */
function slab(origin: number, delta: number, low: number, high: number, span: [number, number]): boolean {
  if (Math.abs(delta) < 1e-9) return origin > low && origin < high;
  let t0 = (low - origin) / delta;
  let t1 = (high - origin) / delta;
  if (t0 > t1) [t0, t1] = [t1, t0];
  if (t0 > span[0]) span[0] = t0;
  if (t1 < span[1]) span[1] = t1;
  return span[0] < span[1];
}

const SPAN: [number, number] = [0, 1];

/** Where the segment (x0, z0) → (x1, z1) is inside a building, as fractions [enter, leave] of it, or null (slab test; the pair is reused). */
function crossing(b: Building, x0: number, z0: number, dx: number, dz: number): [number, number] | null {
  SPAN[0] = 0;
  SPAN[1] = 1;
  return slab(x0, dx, b.x0, b.x1, SPAN) && slab(z0, dz, b.z0, b.z1, SPAN) ? SPAN : null;
}

/** Whether the straight line from (x0, z0) to (x1, z1) crosses a building, seen from above. */
export function lineBlocked(map: LiteMap, x0: number, z0: number, x1: number, z1: number): boolean {
  const dx = x1 - x0;
  const dz = z1 - z0;
  for (const b of map.buildings) if (crossing(b, x0, z0, dx, dz)) return true;
  return false;
}

/**
 * Whether a building or the ground stands between two points in the air: (x0, z0) at height y0 and (x1, z1) at y1
 * (heights above sea level, not above the ground). A line over a roof passes; one into a hillside doesn't.
 */
export function sightBlocked(map: LiteMap, x0: number, z0: number, y0: number, x1: number, z1: number, y1: number): boolean {
  const dx = x1 - x0;
  const dz = z1 - z0;
  const dy = y1 - y0;
  for (const b of map.buildings) {
    const span = crossing(b, x0, z0, dx, dz);
    if (!span) continue;
    // the line's lowest point over the block, against its roof
    if (Math.min(y0 + dy * span[0], y0 + dy * span[1]) < b.base + b.height) return true;
  }
  if (map.heights.length === 0) return false;
  const length = Math.hypot(dx, dz);
  const steps = Math.floor(length / SIGHT_STEP);
  for (let k = 1; k < steps; k += 1) {
    const t = k / steps;
    if (heightAt(map, x0 + dx * t, z0 + dz * t) > y0 + dy * t) return true;
  }
  return false;
}

/** The slope (rise over run) from (x, z) a step of (dx, dz) further. */
export function slope(map: LiteMap, x: number, z: number, dx: number, dz: number): number {
  const run = Math.hypot(dx, dz);
  return run < 1e-9 ? 0 : (heightAt(map, x + dx, z + dz) - heightAt(map, x, z)) / run;
}
