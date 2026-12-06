import { z } from "zod";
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
  /** unit kinds → name and category (the legend, the tooltips), and how far they see the ground (metres, #418) */
  kinds: Record<string, { name: string; category: string | null; sightM?: number | null }>;
}

export interface FrameUnit {
  id: number;
  side: string;
  kind: string;
  x: number;
  y: number;
  /** 0–100 */
  health: number;
  /** rounds left, in percent of the most it has carried (#425); absent: its weapons never run out */
  ammo?: number;
  /** the other side has it identified at this moment (#425: its view lists it) */
  seen?: boolean;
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
  /** the kills the game's report lists since the frame before (#416) */
  kills?: BattleKill[];
}

/** A unit destroyed, and the unit the game credits with it (null: nobody is). */
export interface BattleKill {
  tick: number;
  timeS: number;
  victim: { side: string; id: number | null; kind: string };
  killer: { side: string; id: number | null; kind: string } | null;
}

/** The match report's events in a side's view (the decoder's `skirmish.report`: spawns, refunds and kills). */
const ReportSchema = z.object({
  skirmish: z
    .object({
      report: z
        .object({
          events: z.array(
            z.object({
              kind: z.string(),
              tick: z.number().nullable(),
              side: z.string(),
              unitId: z.number().nullable(),
              unitKind: z.string(),
              killer: z.object({ side: z.string(), unitId: z.number().nullable(), unitKind: z.string() }).nullable().optional(),
            }),
          ),
        })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
});

/** A kill's identity, to tell the ones already sent (each side's view lists the same report). */
export const killKey = (kill: BattleKill) => `${kill.tick}:${kill.victim.side}:${kill.victim.id ?? kill.victim.kind}`;

/** The kills in a view's match report (the raw decoder view: our schema drops the report), in time order. */
export function killsOf(context: Pick<BattleContext, "tickHz">, view: unknown): BattleKill[] {
  const parsed = ReportSchema.safeParse(view);
  const events = parsed.success ? (parsed.data.skirmish?.report?.events ?? []) : [];
  return events
    .filter((event) => event.kind === "kill")
    .map((event) => {
      const tick = event.tick ?? 0;
      return {
        tick,
        timeS: Math.round((tick / context.tickHz) * 10) / 10,
        victim: { side: event.side, id: event.unitId, kind: event.unitKind },
        killer: event.killer ? { side: event.killer.side, id: event.killer.unitId, kind: event.killer.unitKind } : null,
      };
    })
    .sort((a, b) => a.tick - b.tick);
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
  for (const [kind, info] of Object.entries(context.units)) kinds[kind] = { name: info.name, category: info.category, sightM: info.sightM };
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

/** Own units' weapon mounts in a side's raw view (the decoder's `toPlain`; our schema drops them): rounds left per ammunition kind, null for unlimited. */
const MountsSchema = z.object({
  own: z
    .array(
      z.object({
        id: z.number().transform((value) => Math.round(value)),
        mounts: z.array(z.object({ ammo: z.array(z.number().nullable()).default([]) })).default([]),
      }),
    )
    .default([]),
});

/** Each own unit's rounds left, all its mounts and ammunition kinds together; units whose weapons never run out are left out. */
export function roundsOf(raw: unknown): Map<number, number> {
  const parsed = MountsSchema.safeParse(raw);
  const rounds = new Map<number, number>();
  for (const unit of parsed.success ? parsed.data.own : []) {
    const limited = unit.mounts.flatMap((mount) => mount.ammo).filter((left): left is number => left !== null && Number.isFinite(left));
    if (limited.length > 0) rounds.set(unit.id, limited.reduce((sum, left) => sum + left, 0));
  }
  return rounds;
}

/** Same kind, and where an identified enemy stands at the same tick (the view's ids are its own handles, not the unit's). */
const SEEN_WITHIN_M = 5;

/**
 * One frame from each side's view at the same tick (the first view's skirmish gives the holders and scores).
 * `raw` is the side's undecoded plain view, for the ammunition; `mostRounds` (side:id → the most rounds seen) is kept
 * by the caller across frames, so a unit's ammunition reads as a share of what it carried at its fullest (#425).
 */
export function frameOf(
  context: BattleContext,
  views: { side: string; view: PlainView; raw?: unknown }[],
  mostRounds: Map<string, number> = new Map(),
): BattleFrame {
  const first = views[0]?.view;
  const tick = first?.tick ?? 0;
  const units: FrameUnit[] = [];
  for (const { side, view, raw } of views) {
    const rounds = raw === undefined ? new Map<number, number>() : roundsOf(raw);
    for (const unit of view.own) {
      const frameUnit: FrameUnit = {
        id: unit.id,
        side,
        kind: unit.kind,
        x: round1(unit.position[0]),
        y: round1(unit.position[1]),
        health: healthOf(unit, context.units[unit.kind]?.maxHp),
      };
      const left = rounds.get(unit.id);
      if (left !== undefined) {
        const key = `${side}:${unit.id}`;
        const most = Math.max(mostRounds.get(key) ?? 0, left);
        mostRounds.set(key, most);
        frameUnit.ammo = most > 0 ? Math.round((100 * left) / most) : 0;
      }
      units.push(frameUnit);
    }
  }
  // who the other side sees: each view's identified enemies, matched to that side's units
  for (const { side, view } of views) {
    for (const enemy of view.identified) {
      let best: FrameUnit | null = null;
      let bestM = SEEN_WITHIN_M;
      for (const unit of units) {
        if (unit.side === side || unit.kind !== enemy.kind) continue;
        const distance = Math.hypot(unit.x - enemy.position[0], unit.y - enemy.position[1]);
        if (distance <= bestM) {
          best = unit;
          bestM = distance;
        }
      }
      if (best) best.seen = true;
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
