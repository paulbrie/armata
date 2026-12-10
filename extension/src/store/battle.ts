import type { DecisionEntry, LiveState, LiveUnit } from "@/schemas/entities/agent";

/**
 * The Battle tab's figures, derived from what the panel already polls (`live`, the decisions' snapshots): the map, the
 * chain of command, the score race, the armies' worth over time, what was spent and lost. Pure, for any commander
 * (Claude, a network, the scripted AI): nothing here reads a commander's own notes (`live.commander`).
 */

export type Point = readonly [number, number];
export type Holder = "us" | "them" | null;

// --- where things are ---------------------------------------------------------------------------------------

const DESTINATION = /→\s*\[\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\]/;

/** Where an order sends a unit ("move → [980, 760]", "attack_move → [1, 2] (+1 queued)"), or null. */
export function destinationOf(order: string | undefined): Point | null {
  const match = order ? DESTINATION.exec(order) : null;
  return match ? [Number(match[1]), Number(match[2])] : null;
}

const distance = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);

/** an order's destination this near a zone's edge (m) counts as going to it */
export const DESTINATION_M = 200;

type Zone = LiveState["objectives"][number];

/**
 * The zone a unit belongs to in the chain: the one it stands in, else the one its order sends it to (the zone nearest
 * its destination, within `DESTINATION_M` of its edge; needs the zones' positions), else none (elsewhere: at its
 * entry, on the way, idle in the field).
 */
export function zoneOfUnit(unit: Pick<LiveUnit, "zone" | "order">, zones: readonly Zone[]): string | null {
  if (unit.zone) return unit.zone;
  const to = destinationOf(unit.order);
  if (!to) return null;
  let best: { id: string; d: number } | null = null;
  for (const zone of zones) {
    if (!zone.at) continue;
    const d = distance(zone.at, to) - (zone.radius ?? 0);
    if (d <= DESTINATION_M && (!best || d < best.d)) best = { id: zone.id, d };
  }
  return best?.id ?? null;
}

export type Activity = "moving" | "holding" | "engaging" | "withdrawing";
export const ACTIVITIES: readonly Activity[] = ["moving", "holding", "engaging", "withdrawing"];

/** What a unit is doing: leaving the field, firing at something, on its way, or standing (in that order). */
export function activityOf(unit: Pick<LiveUnit, "state" | "order" | "aiming" | "withdrawing">): Activity {
  if (unit.withdrawing || /withdraw|retreat/i.test(unit.state)) return "withdrawing";
  if (unit.aiming?.length || /engag|attack|fir/i.test(unit.state)) return "engaging";
  if (/mov|load|board|unload|planning/i.test(unit.state)) return "moving";
  return "holding";
}

// --- the chain of command -------------------------------------------------------------------------------------

export interface ChainLink {
  /** the zone's id, or null: elsewhere */
  zone: string | null;
  count: number;
}

export interface ChainGroup {
  /** the unit's name ("T-90M"): one row per kind of unit */
  name: string;
  units: { id: number; activity: Activity }[];
  links: ChainLink[];
}

export interface ChainZone {
  /** null: the units in no zone and sent to none */
  id: string | null;
  owner: Holder;
  capturing: Holder;
  progress: number;
  contested: boolean;
  /** ours and the enemies identified within 200 m (0 for elsewhere) */
  ours: number;
  theirs: number;
}

export interface Chain {
  credits: number | null;
  groups: ChainGroup[];
  /** the zones (all of them, the game's order), then elsewhere if any unit is */
  zones: ChainZone[];
  /** kinds beyond `maxGroups` (their units are left out) */
  more: { kinds: number; units: number };
}

const holder = (value: string | null): Holder => (value === "us" || value === "them" ? value : null);

/**
 * Our units by kind (their name), the most numerous first, each linked to the zones its units stand in or are sent
 * to, a pip per unit for what it does; the zones with who holds them and who's near.
 */
export function chainOf(live: LiveState, maxGroups = 6): Chain {
  const byName = new Map<string, LiveUnit[]>();
  for (const unit of live.units) byName.set(unit.name, [...(byName.get(unit.name) ?? []), unit]);
  const all = [...byName].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const shown = all.slice(0, maxGroups);
  const rest = all.slice(maxGroups);
  let elsewhere = false;
  const groups = shown.map(([name, units]): ChainGroup => {
    const counts = new Map<string | null, number>();
    for (const unit of [...units].sort((a, b) => a.id - b.id)) {
      const zone = zoneOfUnit(unit, live.objectives);
      if (zone === null) elsewhere = true;
      counts.set(zone, (counts.get(zone) ?? 0) + 1);
    }
    const order = (zone: string | null) => (zone === null ? Infinity : live.objectives.findIndex((each) => each.id === zone));
    return {
      name,
      units: [...units].sort((a, b) => a.id - b.id).map((unit) => ({ id: unit.id, activity: activityOf(unit) })),
      links: [...counts].map(([zone, count]) => ({ zone, count })).sort((a, b) => order(a.zone) - order(b.zone)),
    };
  });
  const zones: ChainZone[] = live.objectives.map((zone) => ({
    id: zone.id,
    owner: holder(zone.owner),
    capturing: holder(zone.capturing),
    progress: zone.progress,
    contested: zone.contested,
    ours: zone.ours,
    theirs: zone.theirs,
  }));
  if (elsewhere) zones.push({ id: null, owner: null, capturing: null, progress: 0, contested: false, ours: 0, theirs: 0 });
  return {
    credits: live.money?.credits ?? null,
    groups,
    zones,
    more: { kinds: rest.length, units: rest.reduce((sum, [, units]) => sum + units.length, 0) },
  };
}

// --- the map ------------------------------------------------------------------------------------------------------

export interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** the least span (m) a fit shows, so two units side by side don't fill the map */
const MIN_SPAN_M = 300;

/**
 * What the map shows: the map itself when the state says its size (and anything outside it), else everything known
 * (our units, their destinations, the enemies, the zones and their radius, both entries) with a margin.
 */
export function mapBounds(live: LiveState): Bounds | null {
  const points: (readonly number[])[] = [];
  const pad: number[] = [];
  const add = (at: readonly number[] | undefined | null, r = 0) => {
    if (at && at.length >= 2 && Number.isFinite(at[0]) && Number.isFinite(at[1])) {
      points.push(at);
      pad.push(r);
    }
  };
  for (const unit of live.units) {
    add(unit.at);
    add(destinationOf(unit.order));
  }
  for (const enemy of live.enemies) add(enemy.at);
  for (const zone of live.objectives) add(zone.at, zone.radius ?? 0);
  if (live.map) {
    add(knownEntry(live.map.home));
    add(knownEntry(live.map.enemyHome));
  }
  const size = live.map?.size;
  if (size && size[0]! > 0 && size[1]! > 0) {
    const box = { x0: 0, y0: 0, x1: size[0]!, y1: size[1]! };
    points.forEach((at, i) => {
      box.x0 = Math.min(box.x0, at[0]! - pad[i]!);
      box.y0 = Math.min(box.y0, at[1]! - pad[i]!);
      box.x1 = Math.max(box.x1, at[0]! + pad[i]!);
      box.y1 = Math.max(box.y1, at[1]! + pad[i]!);
    });
    return box;
  }
  if (!points.length) return null;
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  points.forEach((at, i) => {
    box.x0 = Math.min(box.x0, at[0]! - pad[i]!);
    box.y0 = Math.min(box.y0, at[1]! - pad[i]!);
    box.x1 = Math.max(box.x1, at[0]! + pad[i]!);
    box.y1 = Math.max(box.y1, at[1]! + pad[i]!);
  });
  // a margin, and at least MIN_SPAN_M each way (around the middle)
  const grow = (lo: number, hi: number): [number, number] => {
    const span = Math.max(MIN_SPAN_M, (hi - lo) * 1.1);
    const mid = (lo + hi) / 2;
    return [mid - span / 2, mid + span / 2];
  };
  const [x0, x1] = grow(box.x0, box.x1);
  const [y0, y1] = grow(box.y0, box.y1);
  return { x0, y0, x1, y1 };
}

export interface Projection {
  /** metres → pixels (one scale both ways: the map isn't stretched) */
  k: number;
  x: (m: number) => number;
  y: (m: number) => number;
  /** the drawing's size */
  width: number;
  height: number;
}

/**
 * The bounds fitted into `width` × at most `maxHeight` pixels, inside `inset` on each side, one scale both ways (y as
 * the game's: down the screen, the south). The height shrinks to the map's shape.
 */
export function project(bounds: Bounds, width: number, maxHeight: number, inset = 8): Projection {
  const spanX = Math.max(1, bounds.x1 - bounds.x0);
  const spanY = Math.max(1, bounds.y1 - bounds.y0);
  const k = Math.min((width - inset * 2) / spanX, (maxHeight - inset * 2) / spanY);
  const height = Math.min(maxHeight, Math.ceil(spanY * k + inset * 2));
  const offX = (width - spanX * k) / 2;
  const offY = (height - spanY * k) / 2;
  return { k, width, height, x: (m) => offX + (m - bounds.x0) * k, y: (m) => offY + (m - bounds.y0) * k };
}

// --- over time ----------------------------------------------------------------------------------------------------

/** A point of a two-line chart: seconds of fighting, then ours and theirs. */
export interface Duo {
  s: number;
  us: number;
  them: number;
}

/**
 * When the fighting started on the battle's clock (`timeS`): from the live state once it fights, else the first
 * decision made fighting (an estimate, to the decision interval), else null.
 */
export function fightStartS(live: LiveState | null, decisions: readonly DecisionEntry[]): number | null {
  if (live && live.phase !== "preparation") return live.timeS - live.fightingS;
  const first = decisions.find((decision) => decision.snapshot && decision.snapshot.phase !== "preparation");
  return first?.snapshot ? first.snapshot.timeS : null;
}

/**
 * The score over the fighting: each decision's snapshot (made fighting, with scores), then the live state's score
 * as the last point; from 0–0 at the start when the decisions reach back to it. Empty before the fighting.
 */
export function scoreSeries(decisions: readonly DecisionEntry[], live: LiveState | null): Duo[] {
  const start = fightStartS(live, decisions);
  if (start === null) return [];
  const points: Duo[] = [];
  for (const decision of decisions) {
    const snapshot = decision.snapshot;
    if (!snapshot?.scores || snapshot.phase === "preparation") continue;
    points.push({ s: Math.max(0, snapshot.timeS - start), us: snapshot.scores.us, them: snapshot.scores.them });
  }
  // from 0–0 only when the decisions reach back to the fighting's start (one from the preparation, or a first score
  // soon after it): a long battle's oldest decisions are dropped (the store keeps its latest), and a panel opened
  // mid-battle gets only the recent ones: a line from 0–0 would draw a history that wasn't
  if (live?.scores && live.phase !== "preparation") points.push({ s: live.fightingS, us: live.scores.us, them: live.scores.them });
  // (the live score counts: early in the fighting, before a decision has scores, it alone draws from 0–0)
  const firstS = points.length ? Math.min(...points.map((point) => point.s)) : Infinity;
  const fromStart = decisions.some((decision) => decision.snapshot?.phase === "preparation") || firstS <= SCORE_FROM_START_S;
  return tidy(points, fromStart ? { s: 0, us: 0, them: 0 } : null);
}

/** a first score this soon after the fighting's start still draws from 0–0 (a decision every few seconds) */
export const SCORE_FROM_START_S = 60;

/** In time order, one point per second (the latest), from `origin` when the first comes later. */
function tidy(points: Duo[], origin: Duo | null): Duo[] {
  const sorted = [...points].sort((a, b) => a.s - b.s);
  const out: Duo[] = [];
  for (const point of sorted) {
    if (out.length && out.at(-1)!.s === point.s) out[out.length - 1] = point;
    else out.push(point);
  }
  if (origin && out.length && out[0]!.s > origin.s) out.unshift(origin);
  return out;
}

/** One look at the armies' worth (credits), as the panel received it. */
export interface WorthPoint {
  /** the state's `liveAt`: a new one is a new point */
  at: string;
  phase: string;
  timeS: number;
  fightingS: number;
  ours: number;
  theirs: number;
}

/** the history keeps this many points; past it, every other older one goes (the whole battle stays, coarser) */
export const MAX_WORTH_POINTS = 600;

/**
 * The history with the state's worth added (a new array), or the same array when there's nothing new (no state, or
 * the one already there).
 */
export function appendWorth(history: WorthPoint[], live: LiveState | null, liveAt: string | null): WorthPoint[] {
  if (!live || !liveAt) return history;
  const last = history.at(-1);
  if (last && (last.at === liveAt || last.timeS > live.timeS)) return history;
  // (fresh plain points: the store hands out proxies, and an array of them assigned back would wrap them again)
  const next = [...history.map((point) => ({ ...point })), { at: liveAt, phase: live.phase, timeS: live.timeS, fightingS: live.fightingS, ours: live.worth.ours, theirs: live.worth.theirs }];
  if (next.length <= MAX_WORTH_POINTS) return next;
  // thin the older half: every other point; the newest half stays whole
  const half = Math.floor(next.length / 2);
  return [...next.slice(0, half).filter((_, index) => index % 2 === 0), ...next.slice(half)];
}

/** The worth over the fighting (the last look before it as 0 s: what was bought in the preparation). */
export function worthSeries(history: readonly WorthPoint[]): Duo[] {
  const fighting = history.filter((point) => point.phase !== "preparation");
  const before = history.filter((point) => point.phase === "preparation").at(-1);
  const points = [...(before ? [{ s: 0, us: before.ours, them: before.theirs }] : []), ...fighting.map((point) => ({ s: point.fightingS, us: point.ours, them: point.theirs }))];
  return tidy(points, null);
}

// --- spending and losses -----------------------------------------------------------------------------------------

export interface Bar {
  label: string;
  /** credits */
  value: number;
  count: number;
}

/** Bars past this many fold into "N more". */
export const MAX_BARS = 6;

function fold(bars: Bar[]): Bar[] {
  const sorted = bars.sort((a, b) => b.value - a.value || b.count - a.count || a.label.localeCompare(b.label));
  if (sorted.length <= MAX_BARS) return sorted;
  const rest = sorted.slice(MAX_BARS - 1);
  return [
    ...sorted.slice(0, MAX_BARS - 1),
    { label: `${rest.length} more kinds`, value: rest.reduce((sum, bar) => sum + bar.value, 0), count: rest.reduce((sum, bar) => sum + bar.count, 0) },
  ];
}

/** Credits spent per kind (admitted purchases), the most first. */
export function spendingBars(live: LiveState): Bar[] {
  return fold(live.bought.map((each) => ({ label: each.name, value: each.credits, count: each.count })));
}

/** Our units destroyed (not those that left the field), by name: how many and what they cost, the costliest first. */
export function lossBars(live: LiveState): Bar[] {
  const byName = new Map<string, Bar>();
  for (const each of live.gone) {
    if (each.how !== "lost") continue;
    const bar = byName.get(each.name) ?? { label: each.name, value: 0, count: 0 };
    bar.value += each.cost ?? 0;
    bar.count += 1;
    byName.set(each.name, bar);
  }
  return fold([...byName.values()]);
}

// --- axes ---------------------------------------------------------------------------------------------------------

/** Round ticks from 0 to at least `max` (about `count` of them). */
export function niceTicks(max: number, count = 3): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((candidate) => candidate >= raw) ?? 10 * power;
  const ticks: number[] = [];
  for (let value = 0; value < max + step - 1e-9; value += step) ticks.push(Math.round(value * 1000) / 1000);
  return ticks;
}

/**
 * A side's entry when the briefing gave one: the battle's context falls back to [0, 0] when it gives none, which would
 * draw a stray entry in the map's corner (and stretch the map to it).
 */
export function knownEntry(at: readonly number[] | null | undefined): readonly number[] | null {
  if (!at || at.length < 2) return null;
  return at[0] === 0 && at[1] === 0 ? null : at;
}
