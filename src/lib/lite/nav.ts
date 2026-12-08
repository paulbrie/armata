import { FIELD, heightAt, insideBuilding, lineBlocked, type LiteMap } from "./map";

/**
 * #469, how a ground unit finds its way: the field cut in CELL-metre squares, the ones a body can't stand in (a
 * building, grown by the widest ground unit's radius) blocked, and for each goal a flow field: every free square's
 * walking cost to the goal (Dijkstra, 8 neighbours, no corner cutting; #470: uphill costs more, a slope too steep to
 * climb is a wall). A unit goes downhill: towards the farthest
 * of the next few squares on its way that it sees straight (worked out once per square and field, the first time a unit
 * stands there), or straight at the goal when nothing stands between. A map's fields are shared by every battle on it
 * (`navFor`). Units' networks no longer steer (#469: the commander gives a place, the simulator the way there);
 * helicopters fly straight.
 */

export const CELL = 20;
export const CELLS = FIELD / CELL;
/** buildings grown by this much: the widest ground unit (a tank, 3.5 m) passes */
const PAD = 4;
/** what a metre up a slope costs over a metre on the flat (per unit of grade), and down */
const UPHILL = 3;
const DOWNHILL = 0.5;
/** steeper than this (rise over run) no vehicle climbs */
const TOO_STEEP = 0.6;
/** squares ahead a unit looks for one it can head to straight */
const LOOKAHEAD = 4;

export interface Field {
  /** the goal */
  gx: number;
  gz: number;
  /** each square's walking distance to it (metres; Infinity: blocked or cut off) */
  dist: Float32Array;
  /** each square's aim: the square to head for, -1 the goal itself (straight), -2 not worked out yet */
  aim: Int32Array;
}

export interface Nav {
  map: LiteMap;
  /** by square (row-major, z then x): 1 where no ground unit fits */
  blocked: Uint8Array;
  /** by square: the ground's height at its centre */
  heights: Float32Array;
  /** by goal square */
  fields: Map<number, Field>;
}

const cellOf = (value: number) => Math.min(CELLS - 1, Math.max(0, Math.floor(value / CELL)));
const centre = (cell: number) => (cell + 0.5) * CELL;
export const squareOf = (x: number, z: number) => cellOf(z) * CELLS + cellOf(x);

export function createNav(map: LiteMap): Nav {
  const blocked = new Uint8Array(CELLS * CELLS);
  const heights = new Float32Array(CELLS * CELLS);
  for (let cz = 0; cz < CELLS; cz += 1)
    for (let cx = 0; cx < CELLS; cx += 1) {
      blocked[cz * CELLS + cx] = insideBuilding(map, centre(cx), centre(cz), PAD) ? 1 : 0;
      heights[cz * CELLS + cx] = heightAt(map, centre(cx), centre(cz));
    }
  return { map, blocked, heights, fields: new Map() };
}

/** maps whose fields are kept (a generation plays a dozen maps, and the evaluation the same three every time) */
const KEPT_MAPS = 48;
const navs = new Map<number, Nav>();

/** A map's navigation, shared by every battle on it (a map is its seed: the same seed, the same buildings). */
export function navFor(map: LiteMap): Nav {
  const kept = navs.get(map.seed);
  if (kept && kept.map.buildings.length === map.buildings.length && kept.map.heights.length === map.heights.length) return kept;
  const nav = createNav(map);
  navs.set(map.seed, nav);
  if (navs.size > KEPT_MAPS) navs.delete(navs.keys().next().value!);
  return nav;
}

const NEIGHBOURS: [number, number, number][] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

/** Whether a step from square (cx, cz) by (dx, dz) is allowed: on the field, free, and a diagonal cuts no corner. */
function passable(blocked: Uint8Array, cx: number, cz: number, dx: number, dz: number): boolean {
  const nx = cx + dx;
  const nz = cz + dz;
  if (nx < 0 || nz < 0 || nx >= CELLS || nz >= CELLS || blocked[nz * CELLS + nx]) return false;
  return dx === 0 || dz === 0 || (!blocked[cz * CELLS + nx] && !blocked[nz * CELLS + cx]);
}

/** Every square's walking cost to the goal square (a binary heap: 10,000 squares, a millisecond or two). */
function buildField(blocked: Uint8Array, heights: Float32Array, goal: number): Float32Array {
  const dist = new Float32Array(CELLS * CELLS).fill(Infinity);
  const heap: number[] = [];
  const keys: number[] = [];
  const push = (cell: number, key: number) => {
    heap.push(cell);
    keys.push(key);
    let i = heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (keys[parent]! <= keys[i]!) break;
      [heap[parent], heap[i]] = [heap[i]!, heap[parent]!];
      [keys[parent], keys[i]] = [keys[i]!, keys[parent]!];
      i = parent;
    }
  };
  const pop = (): [number, number] => {
    const top: [number, number] = [heap[0]!, keys[0]!];
    const lastCell = heap.pop()!;
    const lastKey = keys.pop()!;
    if (heap.length > 0) {
      heap[0] = lastCell;
      keys[0] = lastKey;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let least = i;
        if (left < heap.length && keys[left]! < keys[least]!) least = left;
        if (right < heap.length && keys[right]! < keys[least]!) least = right;
        if (least === i) break;
        [heap[least], heap[i]] = [heap[i]!, heap[least]!];
        [keys[least], keys[i]] = [keys[i]!, keys[least]!];
        i = least;
      }
    }
    return top;
  };
  dist[goal] = 0;
  push(goal, 0);
  while (heap.length > 0) {
    const [cell, d] = pop();
    if (d > dist[cell]!) continue;
    const cx = cell % CELLS;
    const cz = (cell - cx) / CELLS;
    for (const [dx, dz, cost] of NEIGHBOURS) {
      if (!passable(blocked, cx, cz, dx, dz)) continue;
      const next = (cz + dz) * CELLS + cx + dx;
      // walking from `next` to `cell`: up or down
      const run = cost * CELL;
      const grade = (heights[cell]! - heights[next]!) / run;
      if (grade > TOO_STEEP) continue;
      const nd = d + run * (1 + UPHILL * Math.max(0, grade) + DOWNHILL * Math.max(0, -grade));
      if (nd < dist[next]!) {
        dist[next] = nd;
        // the key as stored (float32), or the check on the way out drops it
        push(next, dist[next]!);
      }
    }
  }
  return dist;
}

/** The flow field to (x, z), made the first time it's asked for. */
export function fieldTo(nav: Nav, x: number, z: number): Field {
  const goal = squareOf(x, z);
  let field = nav.fields.get(goal);
  if (!field) {
    field = { gx: x, gz: z, dist: buildField(nav.blocked, nav.heights, goal), aim: new Int32Array(CELLS * CELLS).fill(-2) };
    nav.fields.set(goal, field);
  }
  return field;
}

/** Where a unit on this square heads: the goal straight when nothing stands between, else the farthest of the next squares it sees. */
function aimOf(nav: Nav, field: Field, cell: number): number {
  const known = field.aim[cell]!;
  if (known !== -2) return known;
  const x = centre(cell % CELLS);
  const z = centre(Math.floor(cell / CELLS));
  let aim = -1;
  // straight at the goal when nothing stands between and the way round costs little more (no hill to go round)
  const direct = Math.hypot(field.gx - x, field.gz - z);
  if (lineBlocked(nav.map, x, z, field.gx, field.gz) || nearWall(nav, x, z, field.gx, field.gz) || field.dist[cell]! > direct * 1.15 + CELL) {
    let at = cell;
    for (let ahead = 0; ahead < LOOKAHEAD; ahead += 1) {
      const next = downhill(field.dist, nav.blocked, at);
      if (next < 0) break;
      if (aim >= 0 && lineBlocked(nav.map, x, z, centre(next % CELLS), centre(Math.floor(next / CELLS)))) break;
      aim = next;
      at = next;
    }
  }
  field.aim[cell] = aim;
  return aim;
}

/** The square a unit stands on, or the nearest reachable one around it (a push can leave it against a wall). */
function standing(field: Float32Array, x: number, z: number): number {
  const here = squareOf(x, z);
  if (Number.isFinite(field[here]!)) return here;
  const cx = here % CELLS;
  const cz = (here - cx) / CELLS;
  let best = here;
  let bestD = Infinity;
  for (let dz = -2; dz <= 2; dz += 1)
    for (let dx = -2; dx <= 2; dx += 1) {
      const nx = cx + dx;
      const nz = cz + dz;
      if (nx < 0 || nz < 0 || nx >= CELLS || nz >= CELLS) continue;
      const cell = nz * CELLS + nx;
      const d = field[cell]! + Math.hypot(centre(nx) - x, centre(nz) - z);
      if (d < bestD) {
        best = cell;
        bestD = d;
      }
    }
  return best;
}

/** The free neighbour nearest the goal, or -1 at the goal (or cut off). */
function downhill(field: Float32Array, blocked: Uint8Array, cell: number): number {
  const cx = cell % CELLS;
  const cz = (cell - cx) / CELLS;
  let best = -1;
  let bestD = field[cell]!;
  for (const [dx, dz] of NEIGHBOURS) {
    if (!passable(blocked, cx, cz, dx, dz)) continue;
    const next = (cz + dz) * CELLS + cx + dx;
    if (field[next]! < bestD) {
      best = next;
      bestD = field[next]!;
    }
  }
  return best;
}

export interface Way {
  /** the direction to go in (a unit vector; 0, 0 there) */
  dx: number;
  dz: number;
  /** metres left to walk */
  distance: number;
}

/**
 * The way from (x, z) to the goal (gx, gz) on the ground: the direction to go in now and how far it is. Straight when
 * nothing stands between (or the goal is unreachable from there).
 */
export function wayTo(map: LiteMap, nav: Nav, x: number, z: number, gx: number, gz: number): Way {
  const straight = (): Way => {
    const d = Math.hypot(gx - x, gz - z);
    return d < 0.5 ? { dx: 0, dz: 0, distance: d } : { dx: (gx - x) / d, dz: (gz - z) / d, distance: d };
  };
  const field = fieldTo(nav, gx, gz);
  const cell = standing(field.dist, x, z);
  if (!Number.isFinite(field.dist[cell]!)) return straight();
  const aim = aimOf(nav, field, cell);
  if (aim < 0) return straight();
  const ax = centre(aim % CELLS);
  const az = centre(Math.floor(aim / CELLS));
  const d = Math.hypot(ax - x, az - z);
  return d < 1e-6 ? straight() : { dx: (ax - x) / d, dz: (az - z) / d, distance: field.dist[aim]! + d };
}

/** A straight line that grazes a building (it passes the walls, but a body of the unit's width would scrape one). */
function nearWall(nav: Nav, x: number, z: number, gx: number, gz: number): boolean {
  const d = Math.hypot(gx - x, gz - z);
  const steps = Math.ceil(d / (CELL / 2));
  for (let i = 1; i < steps; i += 1) {
    const t = i / steps;
    if (nav.blocked[squareOf(x + (gx - x) * t, z + (gz - z) * t)]) return true;
  }
  return false;
}

/** The squares' centres from (x, z) to the goal, for the view (at most `limit` points). */
export function pathTo(map: LiteMap, nav: Nav, x: number, z: number, gx: number, gz: number, limit = 120): [number, number][] {
  const points: [number, number][] = [[x, z]];
  if (!lineBlocked(map, x, z, gx, gz) && !nearWall(nav, x, z, gx, gz)) return [...points, [gx, gz]];
  const field = fieldTo(nav, gx, gz);
  let cell = standing(field.dist, x, z);
  for (let i = 0; i < limit; i += 1) {
    const next = downhill(field.dist, nav.blocked, cell);
    if (next < 0) break;
    points.push([centre(next % CELLS), centre(Math.floor(next / CELLS))]);
    cell = next;
  }
  points.push([gx, gz]);
  return points;
}
