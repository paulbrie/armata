import type { PlainView } from "@/schemas/armata/view";
import type { BattleContext } from "@/lib/armata/situation";

/**
 * A simulated battle as a movie (#411): the map once (`BattleScene`), then a frame now and then (`BattleFrame`)
 * with every unit of both sides where it stands. Each side's own units come from that side's view (a side sees
 * all of its own, so the two views together are the whole battle, fog or not). Pure: the views are decoded by
 * whoever plays the game (the lab's worker).
 */

export type Point = [number, number];

export interface BattleScene {
  /** metres, x right, y down (blue enters at the bottom on the maps seen so far) */
  size: Point;
  /** the road network's centre lines and widths (paved areas and polygons left out) */
  roads: { points: Point[]; width: number }[];
  forests: Point[][];
  /** building footprints' centres */
  buildings: Point[];
  objectives: { id: string; center: Point; radius: number; kind: string | null }[];
  entries: { side: string; center: Point }[];
  /** our side first, then the enemy's */
  sides: [string, string];
  /** unit kinds → name and category, for the legend and the tooltips */
  kinds: Record<string, { name: string; category: string | null }>;
}

export interface FrameUnit {
  id: number;
  side: string;
  kind: string;
  x: number;
  y: number;
  /** 0–100 */
  health: number;
}

export interface BattleFrame {
  tick: number;
  timeS: number;
  phase: string | null;
  units: FrameUnit[];
  /** objective id → the side holding it (null: nobody) */
  holders: Record<string, string | null>;
  /** points by side */
  scores: Record<string, number>;
  result: string | null;
}

const round1 = (value: number) => Math.round(value * 10) / 10;
const point = (value: unknown): Point | null =>
  Array.isArray(value) && typeof value[0] === "number" && typeof value[1] === "number" ? [round1(value[0]), round1(value[1])] : null;

/** Drops points closer than `step` metres to the last kept one (a forest's ring has hundreds). */
export function thin(points: Point[], step: number): Point[] {
  const kept: Point[] = [];
  for (const [index, p] of points.entries()) {
    const last = kept.at(-1);
    if (!last || index === points.length - 1 || Math.hypot(p[0] - last[0], p[1] - last[1]) >= step) kept.push(p);
  }
  return kept;
}

interface ScenarioMap {
  size?: unknown;
  surfaces?: { kind?: string; shape?: { kind?: string; points?: unknown[]; width_m?: number } }[];
  forests?: { shape?: { kind?: string; ring?: unknown[] } }[];
  buildings?: { geometry?: { frame?: { translation?: unknown } } }[];
}

/** The map from the battle's scenario (the command line's `battle.scenario`, a JSON string) and its briefing. */
export function sceneOf(scenarioJson: string, context: BattleContext): BattleScene {
  const scenario = JSON.parse(scenarioJson) as { map?: ScenarioMap; skirmish?: { sites?: { entries?: { side: string; center: unknown }[] } } };
  const map = scenario.map ?? {};
  const roads: BattleScene["roads"] = [];
  for (const surface of map.surfaces ?? []) {
    if (surface.shape?.kind !== "stroke" || !["road", "country_road", "dirt_track"].includes(surface.kind ?? "")) continue;
    const points = (surface.shape.points ?? []).map(point).filter((p): p is Point => p !== null);
    if (points.length > 1) roads.push({ points, width: surface.shape.width_m ?? 6 });
  }
  const forests = (map.forests ?? [])
    .map((forest) => thin((forest.shape?.ring ?? []).map(point).filter((p): p is Point => p !== null), 12))
    .filter((ring) => ring.length > 2);
  const buildings = (map.buildings ?? []).map((building) => point(building.geometry?.frame?.translation)).filter((p): p is Point => p !== null);
  const entries = (scenario.skirmish?.sites?.entries ?? [])
    .map((entry) => ({ side: entry.side, center: point(entry.center) }))
    .filter((entry): entry is { side: string; center: Point } => entry.center !== null);
  const kinds: BattleScene["kinds"] = {};
  for (const [kind, info] of Object.entries(context.units)) kinds[kind] = { name: info.name, category: info.category };
  return {
    size: point(map.size) ?? [context.mapSize[0], context.mapSize[1]],
    roads,
    forests,
    buildings,
    objectives: context.objectives.map((objective) => ({
      id: objective.id,
      center: [objective.center[0], objective.center[1]],
      radius: objective.radius,
      kind: objective.kind,
    })),
    entries,
    sides: [context.me.side, context.enemySide],
    kinds,
  };
}

/** A unit's health in percent, as the situation reckons it (a squad: its soldiers' average). */
function healthOf(unit: PlainView["own"][number], maxHp: number | null | undefined): number {
  const squad = unit.memberHp.length > 0 && unit.hp === 0;
  const health = squad ? unit.memberHp.reduce((sum, hp) => sum + hp, 0) / unit.memberHp.length : maxHp ? (100 * unit.hp) / maxHp : unit.hp;
  return Math.max(0, Math.min(100, Math.round(health)));
}

/** One frame from each side's view at the same tick (the first view's skirmish gives the holders and scores). */
export function frameOf(context: BattleContext, views: { side: string; view: PlainView }[]): BattleFrame {
  const first = views[0]?.view;
  const tick = first?.tick ?? 0;
  const units: FrameUnit[] = [];
  for (const { side, view } of views) {
    for (const unit of view.own) {
      units.push({
        id: unit.id,
        side,
        kind: unit.kind,
        x: round1(unit.position[0]),
        y: round1(unit.position[1]),
        health: healthOf(unit, context.units[unit.kind]?.maxHp),
      });
    }
  }
  const skirmish = first?.skirmish ?? null;
  const holders: Record<string, string | null> = {};
  for (const objective of skirmish?.objectives ?? []) holders[objective.id] = objective.owner ?? null;
  // the view's scores are [blue, red]
  const [blue, red] = skirmish?.scores ?? [0, 0];
  return {
    tick,
    timeS: Math.round((tick / context.tickHz) * 10) / 10,
    phase: skirmish?.phase ?? null,
    units,
    holders,
    scores: { blue: Math.round(blue), red: Math.round(red) },
    result: skirmish?.result ?? null,
  };
}
