import { FIELD, heightAt, type LiteMap } from "./map";

/**
 * #470, what a unit sees of the field from where it stands (its "viewshed"), for the view: the ground cut in
 * VIEW_CELL squares, each marked when a vehicle standing there (TARGET_HEIGHT tall) would be in its sight, the hills
 * and the blocks taken into account. A radial sweep: rays out from its sights, each keeping the highest horizon it
 * has passed (the ground, or a block's roof); a square beyond is seen if what stands on it rises above that horizon,
 * so a far slope facing the unit shows while the valley before it doesn't. Out to its sight's reach.
 * The simulator's own sight (`sim.ts`, a line per pair of units) is what counts in a battle; this draws it.
 */

export const VIEW_CELL = 20;
export const VIEW_CELLS = FIELD / VIEW_CELL;
/** rays round a unit; along each, a sample every VIEW_STEP metres */
const RAYS = 512;
const VIEW_STEP = VIEW_CELL;
/** what it looks for: a vehicle's roof over the ground */
export const TARGET_HEIGHT = 2.4;

/** Each square's ground at its centre, and the roof of the block on it (NaN: none); worked out once per map. */
interface Surface {
  ground: Float32Array;
  roof: Float32Array;
}
const surfaces = new WeakMap<LiteMap, Surface>();

function surfaceOf(map: LiteMap): Surface {
  let surface = surfaces.get(map);
  if (surface) return surface;
  const ground = new Float32Array(VIEW_CELLS * VIEW_CELLS);
  const roof = new Float32Array(VIEW_CELLS * VIEW_CELLS).fill(Number.NaN);
  for (let j = 0; j < VIEW_CELLS; j += 1)
    for (let i = 0; i < VIEW_CELLS; i += 1) {
      const x = (i + 0.5) * VIEW_CELL;
      const z = (j + 0.5) * VIEW_CELL;
      ground[j * VIEW_CELLS + i] = heightAt(map, x, z);
      for (const b of map.buildings) if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) roof[j * VIEW_CELLS + i] = b.base + b.height;
    }
  surface = { ground, roof };
  surfaces.set(map, surface);
  return surface;
}

/**
 * Marks (`out[cell] |= mark`) the squares a unit at (x, z), its sights `eye` metres over sea level, sees within `reach`.
 * `out` has VIEW_CELLS² squares, row-major (z, then x).
 */
export function viewshed(map: LiteMap, x: number, z: number, eye: number, reach: number, out: Uint8Array, mark: number) {
  const here = Math.min(VIEW_CELLS - 1, Math.max(0, Math.floor(z / VIEW_CELL))) * VIEW_CELLS + Math.min(VIEW_CELLS - 1, Math.max(0, Math.floor(x / VIEW_CELL)));
  out[here] = out[here]! | mark;
  const steps = Math.floor(reach / VIEW_STEP);
  const { ground: grounds, roof: roofs } = surfaceOf(map);
  for (let ray = 0; ray < RAYS; ray += 1) {
    const angle = (ray / RAYS) * Math.PI * 2;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    // the steepest the horizon has risen so far (rise over run from its sights)
    let horizon = -Infinity;
    for (let s = 1; s <= steps; s += 1) {
      const d = s * VIEW_STEP;
      const px = x + dx * d;
      const pz = z + dz * d;
      if (px < 0 || pz < 0 || px >= FIELD || pz >= FIELD) break;
      const cell = Math.floor(pz / VIEW_CELL) * VIEW_CELLS + Math.floor(px / VIEW_CELL);
      const ground = grounds[cell]!;
      const roof = roofs[cell]!;
      // a vehicle there (none stands in a block: its roof is what's seen)
      const surface = Number.isNaN(roof) ? ground : roof;
      const top = Number.isNaN(roof) ? ground + TARGET_HEIGHT : roof;
      if ((top - eye) / d >= horizon) out[cell] = out[cell]! | mark;
      const rise = (surface - eye) / d;
      if (rise > horizon) horizon = rise;
    }
  }
}
