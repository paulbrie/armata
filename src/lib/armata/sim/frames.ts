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
  /** what its weapons are aimed at now (#425), each target once */
  targets?: FrameTarget[];
}

/**
 * A weapon's aim (#425): a unit of the other side (`unit`: its side and id, where it stands), an enemy detected but
 * not identified (`contact`: the detection's centre), or a place on the ground (`ground`).
 */
export type FrameTarget = { kind: "unit"; side: string; id: number; x: number; y: number } | { kind: "contact" | "ground"; x: number; y: number };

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

/**
 * A game's match report in short (#416, a test's games): each kind of event (spawns, kills, refunds…) counted by side
 * and unit name, and who killed whom ("blue M1E3 Abrams → red ZTQ-15"). From either side's view, each event once.
 */
export interface GameReport {
  events: Record<string, Record<string, Record<string, number>>>;
  kills: Record<string, number>;
}

export function reportOf(context: Pick<BattleContext, "units">, views: unknown[]): GameReport {
  const name = (kind: string) => context.units[kind]?.name ?? kind;
  const seen = new Set<string>();
  const report: GameReport = { events: {}, kills: {} };
  for (const view of views) {
    const parsed = ReportSchema.safeParse(view);
    for (const event of parsed.success ? (parsed.data.skirmish?.report?.events ?? []) : []) {
      const key = `${event.kind}:${event.tick}:${event.side}:${event.unitId ?? event.unitKind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const bySide = (report.events[event.kind] ??= {});
      const byName = (bySide[event.side] ??= {});
      byName[name(event.unitKind)] = (byName[name(event.unitKind)] ?? 0) + 1;
      if (event.kind === "kill" && event.killer) {
        const pair = `${event.killer.side} ${name(event.killer.unitKind)} → ${event.side} ${name(event.unitKind)}`;
        report.kills[pair] = (report.kills[pair] ?? 0) + 1;
      }
    }
  }
  return report;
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

/**
 * Own units' weapon mounts in a side's raw view (the decoder's `toPlain`; our schema drops them): rounds left per
 * ammunition kind (null: unlimited), and what the mount is aimed at (`identified` or `contact` with that side's
 * handle, or a ground point).
 */
const MountsSchema = z.object({
  own: z
    .array(
      z.object({
        id: z.number().transform((value) => Math.round(value)),
        mounts: z
          .array(
            z.object({
              ammo: z.array(z.number().nullable()).default([]),
              target: z
                .object({ kind: z.string(), id: z.number().nullable().optional(), point: z.array(z.number()).nullable().optional() })
                .nullable()
                .optional(),
            }),
          )
          .default([]),
      }),
    )
    .default([]),
});
type RawMount = z.output<typeof MountsSchema>["own"][number]["mounts"][number];

/** Each own unit's mounts, by its id (none from a view it can't read). */
function mountsOf(raw: unknown): Map<number, RawMount[]> {
  const parsed = MountsSchema.safeParse(raw);
  return new Map(parsed.success ? parsed.data.own.map((unit) => [unit.id, unit.mounts]) : []);
}

/** Rounds left, all mounts and ammunition kinds together; null when its weapons never run out. */
const roundsIn = (mounts: RawMount[]): number | null => {
  const limited = mounts.flatMap((mount) => mount.ammo).filter((left): left is number => left !== null && Number.isFinite(left));
  return limited.length > 0 ? limited.reduce((sum, left) => sum + left, 0) : null;
};

/** Each own unit's rounds left, all its mounts and ammunition kinds together; units whose weapons never run out are left out. */
export function roundsOf(raw: unknown): Map<number, number> {
  const rounds = new Map<number, number>();
  for (const [id, mounts] of mountsOf(raw)) {
    const left = roundsIn(mounts);
    if (left !== null) rounds.set(id, left);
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
  const mountsBySide = new Map(views.map(({ side, raw }) => [side, raw === undefined ? new Map<number, RawMount[]>() : mountsOf(raw)]));
  for (const { side, view } of views) {
    const mounts = mountsBySide.get(side)!;
    for (const unit of view.own) {
      const frameUnit: FrameUnit = {
        id: unit.id,
        side,
        kind: unit.kind,
        x: round1(unit.position[0]),
        y: round1(unit.position[1]),
        health: healthOf(unit, context.units[unit.kind]?.maxHp),
      };
      const left = roundsIn(mounts.get(unit.id) ?? []);
      if (left !== null) {
        const key = `${side}:${unit.id}`;
        const most = Math.max(mostRounds.get(key) ?? 0, left);
        mostRounds.set(key, most);
        frameUnit.ammo = most > 0 ? Math.round((100 * left) / most) : 0;
      }
      units.push(frameUnit);
    }
  }
  // who the other side sees: each view's identified enemies, matched to that side's units (by the view's handle)
  const identifiedBySide = new Map<string, Map<number, FrameUnit>>();
  for (const { side, view } of views) {
    const identified = new Map<number, FrameUnit>();
    identifiedBySide.set(side, identified);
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
      if (best) {
        best.seen = true;
        identified.set(enemy.id, best);
      }
    }
  }
  // what each unit's weapons are aimed at: an identified enemy (that unit), a contact (its centre), a ground point
  for (const { side, view } of views) {
    const mounts = mountsBySide.get(side)!;
    const identified = identifiedBySide.get(side)!;
    const contacts = new Map(view.contacts.map((contact) => [contact.id, contact]));
    for (const unit of units) {
      if (unit.side !== side) continue;
      const targets: FrameTarget[] = [];
      const keys = new Set<string>();
      for (const mount of mounts.get(unit.id) ?? []) {
        const aim = mount.target;
        if (!aim) continue;
        const handle = aim.id === null || aim.id === undefined ? null : Math.round(aim.id);
        const enemy = aim.kind === "identified" && handle !== null ? identified.get(handle) : undefined;
        const contact = aim.kind === "contact" && handle !== null ? contacts.get(handle) : undefined;
        const ground = aim.point && Number.isFinite(aim.point[0]) && Number.isFinite(aim.point[1]) ? aim.point : null;
        const target: FrameTarget | null = enemy
          ? { kind: "unit", side: enemy.side, id: enemy.id, x: enemy.x, y: enemy.y }
          : contact
            ? { kind: "contact", x: round1(contact.center[0]), y: round1(contact.center[1]) }
            : ground
              ? { kind: "ground", x: round1(ground[0]!), y: round1(ground[1]!) }
              : null;
        if (!target) continue;
        const key = target.kind === "unit" ? `${target.side}:${target.id}` : `${target.kind}:${target.x}:${target.y}`;
        if (keys.has(key)) continue;
        keys.add(key);
        targets.push(target);
      }
      if (targets.length > 0) unit.targets = targets;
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
