/**
 * #733, cover on Armata's map: its houses (a squad occupies one: `occupy_building`, the building's index in the map's
 * list) and its tree lines (a forest, or within `TREE_LINE_M` of its edge). Read once per map from the scenario the
 * engine resumes (`coverOf`). Pure.
 */

export type CoverPoint = [number, number];

export interface CoverMap {
  /** each building's centre, by its id (its index in the map's buildings) */
  buildings: CoverPoint[];
  /** each forest's outline, and its bounding box (min x, min y, max x, max y) */
  forests: { ring: CoverPoint[]; box: [number, number, number, number] }[];
}

/** a unit this near a forest's edge (or inside it) is in its tree line (metres) */
export const TREE_LINE_M = 15;

export const NO_COVER: CoverMap = { buildings: [], forests: [] };

const pointOf = (value: unknown): CoverPoint | null =>
  Array.isArray(value) && Number.isFinite(value[0]) && Number.isFinite(value[1]) ? [Number(value[0]), Number(value[1])] : null;

interface ScenarioMap {
  buildings?: { geometry?: { frame?: { translation?: unknown } } }[];
  forests?: { shape?: { ring?: unknown[] } }[];
}

/** The houses and forests of a scenario (the command line's JSON, as the engine resumes it; or already parsed). */
export function coverOf(scenario: string | unknown): CoverMap {
  const parsed = typeof scenario === "string" ? (JSON.parse(scenario) as unknown) : scenario;
  const map = (((parsed ?? {}) as { map?: ScenarioMap }).map ?? {}) as ScenarioMap;
  const buildings = (map.buildings ?? []).map((building) => pointOf(building.geometry?.frame?.translation) ?? [Number.NaN, Number.NaN]) as CoverPoint[];
  const forests = (map.forests ?? [])
    .map((forest) => (forest.shape?.ring ?? []).map(pointOf).filter((p): p is CoverPoint => p !== null))
    .filter((ring) => ring.length > 2)
    .map((ring) => {
      const xs = ring.map((p) => p[0]);
      const ys = ring.map((p) => p[1]);
      return { ring, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as [number, number, number, number] };
    });
  return { buildings, forests };
}

function inside(ring: CoverPoint[], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/** The nearest point of a ring's edge to (x, y), and how far. */
function nearestOnRing(ring: CoverPoint[], x: number, y: number): { point: CoverPoint; metres: number } {
  let best: CoverPoint = ring[0]!;
  let bestM = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [ax, ay] = ring[j]!;
    const [bx, by] = ring[i]!;
    const dx = bx - ax;
    const dy = by - ay;
    const length = dx * dx + dy * dy;
    const t = length > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
    const px = ax + t * dx;
    const py = ay + t * dy;
    const metres = Math.hypot(px - x, py - y);
    if (metres < bestM) {
      bestM = metres;
      best = [px, py];
    }
  }
  return { point: best, metres: bestM };
}

/** Whether (x, y) is in a tree line: inside a forest, or within `TREE_LINE_M` of its edge. */
export function inTreeLine(cover: CoverMap, x: number, y: number): boolean {
  for (const forest of cover.forests) {
    const [x0, y0, x1, y1] = forest.box;
    if (x < x0 - TREE_LINE_M || x > x1 + TREE_LINE_M || y < y0 - TREE_LINE_M || y > y1 + TREE_LINE_M) continue;
    if (inside(forest.ring, x, y) || nearestOnRing(forest.ring, x, y).metres <= TREE_LINE_M) return true;
  }
  return false;
}

/** The nearest tree line's edge within `within` metres (null: none). */
export function nearestTreeLine(cover: CoverMap, x: number, y: number, within: number): { point: CoverPoint; metres: number } | null {
  let best: { point: CoverPoint; metres: number } | null = null;
  for (const forest of cover.forests) {
    const [x0, y0, x1, y1] = forest.box;
    if (x < x0 - within || x > x1 + within || y < y0 - within || y > y1 + within) continue;
    const near = inside(forest.ring, x, y) ? { point: [x, y] as CoverPoint, metres: 0 } : nearestOnRing(forest.ring, x, y);
    if (near.metres <= within && (!best || near.metres < best.metres)) best = near;
  }
  return best;
}

/** The nearest building within `within` metres: its id and centre (null: none). */
export function nearestBuilding(cover: CoverMap, x: number, y: number, within: number): { id: number; point: CoverPoint; metres: number } | null {
  let best: { id: number; point: CoverPoint; metres: number } | null = null;
  cover.buildings.forEach((point, id) => {
    const metres = Math.hypot(point[0] - x, point[1] - y);
    if (metres <= within && (!best || metres < best.metres)) best = { id, point, metres };
  });
  return best;
}
