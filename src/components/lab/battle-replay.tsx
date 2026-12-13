"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { BattleFrame, BattleKill, BattleScene, FrameTarget, FrameUnit } from "@/lib/armata/sim/frames";
import { ShotsLayer } from "@/components/lab/shots-layer";
import { UnitsOverlay } from "@/components/lab/units-overlay";
import { BattleTallier } from "@/lib/armata/sim/unit-tally";

/**
 * A simulated battle from above (#411): the map (ground, forests, roads, buildings), the objectives tinted by
 * who holds them, the entries, and every unit of both sides where it stood, with the last seconds of its path
 * behind it. Frames arrive while the game is still being played; the movie can follow the edge. Colour follows
 * the side (blue / red, the reference palette's diverging poles), shape the unit's category; the legend says
 * both, and each mark's tooltip names it, so colour is never alone.
 */

const SIDE_CLASS: Record<string, { fill: string; stroke: string; tint: string }> = {
  blue: { fill: "fill-[#2a78d6] dark:fill-[#3987e5]", stroke: "stroke-[#2a78d6] dark:stroke-[#3987e5]", tint: "fill-[#2a78d6]/20 dark:fill-[#3987e5]/25" },
  red: { fill: "fill-[#e34948] dark:fill-[#e66767]", stroke: "stroke-[#e34948] dark:stroke-[#e66767]", tint: "fill-[#e34948]/20 dark:fill-[#e66767]/25" },
};
const NEUTRAL = { fill: "fill-[#898781]", stroke: "stroke-[#898781]", tint: "fill-[#898781]/10" };
const sideClass = (side: string | null | undefined) => (side ? (SIDE_CLASS[side] ?? NEUTRAL) : NEUTRAL);
const SIDE_TEXT: Record<string, string> = { blue: "text-[#2a78d6] dark:text-[#3987e5]", red: "text-[#e34948] dark:text-[#e66767]" };
const sideText = (side: string) => SIDE_TEXT[side] ?? "text-muted-foreground";

const CATEGORY_LABEL: Record<string, string> = {
  inf: "infantry",
  veh: "vehicle",
  rec: "recon",
  sup: "support",
  hel: "helicopter",
  air: "aircraft",
};
type Shape = "circle" | "square" | "diamond" | "hexagon" | "triangle" | "down";
/** one shape per category (the shop's order); anything else is a square */
const SHAPES: Record<string, Shape> = { inf: "circle", veh: "square", rec: "diamond", sup: "hexagon", hel: "triangle", air: "down" };
const shapeOf = (category: string | null | undefined): Shape => (category && SHAPES[category]) || "square";

const SPEEDS = [1, 5, 10, 30, 60] as const;
/** seconds of path drawn behind a unit */
const TRAIL_S = 20;

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The last frame at or before `timeS` (frames are in time order). */
export function frameIndexAt(frames: Pick<BattleFrame, "timeS">[], timeS: number): number {
  let low = 0;
  let high = frames.length - 1;
  if (high < 0) return -1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (frames[middle]!.timeS <= timeS) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Each unit's path over the frames from `from` to `to` (inclusive), by unit (side and id). */
export function trailsOf(frames: BattleFrame[], from: number, to: number): Map<string, [number, number][]> {
  const trails = new Map<string, [number, number][]>();
  for (let index = Math.max(0, from); index <= to; index++) {
    for (const unit of frames[index]?.units ?? []) {
      const key = `${unit.side}:${unit.id}`;
      const trail = trails.get(key);
      if (trail) trail.push([unit.x, unit.y]);
      else trails.set(key, [[unit.x, unit.y]]);
    }
  }
  return trails;
}

function Mark({ shape, x, y, r, className }: { shape: Shape; x: number; y: number; r: number; className: string }) {
  if (shape === "circle") return <circle cx={x} cy={y} r={r} className={className} />;
  if (shape === "square") return <rect x={x - r} y={y - r} width={2 * r} height={2 * r} className={className} />;
  if (shape === "diamond") return <polygon points={`${x},${y - r * 1.25} ${x + r * 1.25},${y} ${x},${y + r * 1.25} ${x - r * 1.25},${y}`} className={className} />;
  if (shape === "hexagon") {
    const points = Array.from({ length: 6 }, (_, i) => `${x + r * 1.15 * Math.cos((Math.PI / 3) * i)},${y + r * 1.15 * Math.sin((Math.PI / 3) * i)}`);
    return <polygon points={points.join(" ")} className={className} />;
  }
  const flip = shape === "down" ? -1 : 1;
  return <polygon points={`${x},${y - flip * r * 1.3} ${x + r * 1.15},${y + flip * r * 0.8} ${x - r * 1.15},${y + flip * r * 0.8}`} className={className} />;
}

/** A unit's ground sight in metres, when its kind says (aircraft see the ground at 1 m: no circle for them). */
export function sightOf(scene: Pick<BattleScene, "kinds">, unit: Pick<FrameUnit, "kind">): number | null {
  const sight = scene.kinds[unit.kind]?.sightM ?? null;
  return sight !== null && sight >= 10 ? sight : null;
}

/** Health's colour: green, then amber below 60 %, red below 30 % (the number is in the tooltip). */
export const lifeClass = (health: number) =>
  health >= 60 ? "fill-[#3a9a4a] dark:fill-[#4fb35f]" : health >= 30 ? "fill-[#d9a21b] dark:fill-[#e3b13a]" : "fill-[#d64545] dark:fill-[#e05d5d]";

/** A unit's life bar, centred above it (#418). */
function LifeBar({ x, y, width, height, health }: { x: number; y: number; width: number; height: number; health: number }) {
  const left = x - width / 2;
  return (
    <g aria-hidden>
      <rect x={left} y={y - height / 2} width={width} height={height} className="fill-[#1f1e1b]/45 dark:fill-black/60" />
      <rect x={left} y={y - height / 2} width={(width * Math.max(0, Math.min(100, health))) / 100} height={height} className={lifeClass(health)} />
    </g>
  );
}

/** Ammunition's colour: a neutral ink, so it doesn't read as health (#425). */
const AMMO_CLASS = "fill-[#55534d] dark:fill-[#d6d4cb]";

/** A unit's ammunition bar, under its life bar: rounds left, of the most it carried (#425). */
function AmmoBar({ x, y, width, height, ammo }: { x: number; y: number; width: number; height: number; ammo: number }) {
  const left = x - width / 2;
  return (
    <g aria-hidden>
      <rect x={left} y={y - height / 2} width={width} height={height} className="fill-[#1f1e1b]/20 dark:fill-black/45" />
      <rect x={left} y={y - height / 2} width={(width * Math.max(0, Math.min(100, ammo))) / 100} height={height} className={AMMO_CLASS} />
    </g>
  );
}

/** A unit's tooltip: side, type, id, health, and what it has left, sees, aims at, and whether the other side sees it. */
export function unitTitle(unit: FrameUnit, kind: string, sight: number | null, other: string, targets: string[] = []): string {
  const parts = [`${capitalize(unit.side)} · ${kind} #${unit.id}`, `${unit.health}% life`];
  if (unit.ammo !== undefined) parts.push(`${unit.ammo}% ammunition`);
  if (sight) parts.push(`sees ${sight} m`);
  if (targets.length > 0) parts.push(`targets ${targets.join(", ")}`);
  if (unit.seen) parts.push(`seen by ${capitalize(other)}`);
  return parts.join(" · ");
}

/** What a weapon aims at, in words: the unit (side, type, id), or an unidentified contact, or the ground (#425). */
export function targetLabel(target: FrameTarget, frame: Pick<BattleFrame, "units">, name: (kind: string) => string): string {
  if (target.kind !== "unit") return target.kind === "contact" ? "an unidentified contact" : "a point on the ground";
  const unit = frame.units.find((item) => item.side === target.side && item.id === target.id);
  return `${capitalize(target.side)} ${unit ? name(unit.kind) : "unit"} #${target.id}`;
}

/** The frame `delta` frames from `index`, kept within the movie (the step buttons and the ← → keys). */
export const stepIndex = (count: number, index: number, delta: number) => Math.max(0, Math.min(count - 1, index + delta));

/** A line from a unit to what it aims at, with an arrowhead at the target's edge (#425). */
function TargetLine({ from, target, r, className }: { from: FrameUnit; target: FrameTarget; r: number; className: { stroke: string; fill: string } }) {
  const dx = target.x - from.x;
  const dy = target.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length < r * 2) return null;
  const [ux, uy] = [dx / length, dy / length];
  // stop short of the target's mark, so the arrowhead points at it
  const tipX = target.x - ux * r * 1.5;
  const tipY = target.y - uy * r * 1.5;
  const head = r * 1.1;
  const baseX = tipX - ux * head;
  const baseY = tipY - uy * head;
  return (
    <g aria-hidden>
      <line
        x1={from.x + ux * r * 1.2}
        y1={from.y + uy * r * 1.2}
        x2={baseX}
        y2={baseY}
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
        strokeDasharray={target.kind === "unit" ? undefined : "5 4"}
        opacity="0.8"
        className={className.stroke}
      />
      <polygon
        points={`${tipX},${tipY} ${baseX - uy * head * 0.55},${baseY + ux * head * 0.55} ${baseX + uy * head * 0.55},${baseY - ux * head * 0.55}`}
        opacity="0.8"
        className={className.fill}
      />
    </g>
  );
}

/** (one empty list: a default that stays the same, so the memos on it hold) */
const NO_KILLS: BattleKill[] = [];

export interface BattleReplayProps {
  scene: BattleScene;
  frames: BattleFrame[];
  /** the game is still being played: more frames will come */
  live: boolean;
  /** who destroyed whom (the game's report), in time order */
  kills?: BattleKill[];
  /**
   * #733: each unit's orders as its commander gave them (lite's networks), drawn under it with a line to where it's
   * sent; null for a unit it has none for. Given: an "Orders" switch shows them (on by default).
   */
  orders?: (unit: FrameUnit, frameIndex: number) => UnitOrderMark | null;
  /** #733: the replay played to the end of a battle that's over (once) */
  onEnd?: () => void;
  /** #733: what goes above the kills, for the frame shown (each side's money and fills) */
  aside?: (frameIndex: number) => ReactNode;
  /**
   * #733: the battle's summary, over the map for `SUMMARY_MS` once the replay of a battle that's over reaches its end
   * (kept while the pointer is on it), before `onEnd`
   */
  summary?: () => ReactNode;
  /** #733: the frame shown changed (its index): what follows the replay elsewhere on the page */
  onFrame?: (frameIndex: number) => void;
}

/** how long a battle's summary stays over its map */
export const SUMMARY_MS = 3000;

/** A unit's orders, as drawn: a line of text, coloured by the stance, and where it's sent. */
export interface UnitOrderMark {
  label: string;
  tone: "attack" | "survival" | "balanced";
  goal: [number, number] | null;
}

const ORDER_TONE: Record<UnitOrderMark["tone"], string> = {
  attack: "fill-[#c2410c] dark:fill-[#fb923c]",
  survival: "fill-[#15803d] dark:fill-[#4ade80]",
  balanced: "fill-[#57534e] dark:fill-[#d6d3d1]",
};
const ORDER_LINE: Record<UnitOrderMark["tone"], string> = {
  attack: "stroke-[#c2410c] dark:stroke-[#fb923c]",
  survival: "stroke-[#15803d] dark:stroke-[#4ade80]",
  balanced: "stroke-[#57534e] dark:stroke-[#d6d3d1]",
};

export function BattleReplay({ scene, frames, live, kills = NO_KILLS, orders, onEnd, aside, summary, onFrame }: BattleReplayProps) {
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;
  const endedRef = useRef(false);
  const summaryRef = useRef(summary);
  summaryRef.current = summary;
  // #733: the summary shown (the replay at its end), and whether the pointer keeps it there
  const [summing, setSumming] = useState(false);
  const hoveredRef = useRef(false);
  const dueRef = useRef(false);
  const finish = () => {
    dueRef.current = false;
    setSumming(false);
    onEndRef.current?.();
  };
  useEffect(() => {
    if (!summing) return;
    const timer = setTimeout(() => {
      if (hoveredRef.current) dueRef.current = true;
      else finish();
    }, SUMMARY_MS);
    return () => clearTimeout(timer);
  }, [summing]);
  // #733: each unit's orders under it (when the battle has them)
  const [showOrders, setShowOrders] = useState(true);
  const [timeS, setTimeS] = useState(0);
  // each unit's type beside its symbol (#416); off when the map gets crowded
  const [names, setNames] = useState(true);
  // how far each unit sees the ground, as a circle (#418)
  const [ranges, setRanges] = useState(true);
  // a ring, in the other side's colour, round each unit the other side has identified (#425)
  const [rings, setRings] = useState(true);
  // a line from each unit to what its weapons aim at (#425)
  const [aims, setAims] = useState(true);
  // #733: the shots in the air (rifles' bursts, guns' tracers, shells' arcs, missiles, rockets) at the replay's clock
  const [shots, setShots] = useState(true);
  // each side's units on the field, by kind with Armata's icons, over the map
  const [units, setUnits] = useState(true);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(10);
  const lastS = frames.at(-1)?.timeS ?? 0;
  const lastRef = useRef(lastS);
  lastRef.current = lastS;
  const liveRef = useRef(live);
  liveRef.current = live;

  // the clock: battle seconds go by at `speed`× while playing; at the edge it waits for more (live) or stops
  useEffect(() => {
    if (!playing) return;
    let previous = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const elapsed = (now - previous) / 1000;
      previous = now;
      setTimeS((current) => {
        const next = Math.min(current + elapsed * speed, lastRef.current);
        if (next >= lastRef.current && !liveRef.current) {
          setPlaying(false);
          if (!endedRef.current) {
            endedRef.current = true;
            // after this render: the summary a moment, then the caller may start another battle
            if (summaryRef.current) setTimeout(() => setSumming(true), 0);
            else setTimeout(() => onEndRef.current?.(), 0);
          }
        }
        return next;
      });
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, speed]);

  const index = frameIndexAt(frames, timeS);
  const onFrameRef = useRef(onFrame);
  useEffect(() => {
    onFrameRef.current = onFrame;
  });
  useEffect(() => {
    onFrameRef.current?.(index);
  }, [index]);
  const frame = index >= 0 ? frames[index]! : null;
  // step by step (#425): the frame before or after the one shown, paused
  const step = (delta: number) => {
    if (frames.length === 0) return;
    setPlaying(false);
    setTimeS(frames[stepIndex(frames.length, index, delta)]!.timeS);
  };
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented) return;
      // the time slider, the speed and any field keep their own arrows
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, select, textarea, [contenteditable='true']")) return;
      event.preventDefault();
      stepRef.current(event.key === "ArrowLeft" ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const trailFrom = index >= 0 ? frameIndexAt(frames, Math.max(0, frame!.timeS - TRAIL_S)) : 0;
  // #945: each unit's kills and damage so far, and the units lost (only while the units overlay is open): one tally that
  // takes the frames as the replay steps on, begun again when it steps back or another battle comes
  // (the same battle while its first frame and the last one taken are where they were: callers pass a new list each time)
  const tallier = useRef<{ first: BattleFrame; last: BattleFrame | null; tallier: BattleTallier } | null>(null);
  const tally = useMemo(() => {
    if (!units || index < 0) return undefined;
    let held = tallier.current;
    const same = held && held.first === frames[0] && held.tallier.count <= index + 1 && (held.last === null || frames[held.tallier.count - 1] === held.last);
    if (!held || !same) held = tallier.current = { first: frames[0]!, last: null, tallier: new BattleTallier() };
    while (held.tallier.count <= index) held.tallier.add(frames[held.tallier.count]!);
    held.last = frames[index]!;
    // (a kill is stamped as its victim goes, a moment after its last frame: the tally counts one only once it's gone)
    const upTo = frames[index]!.timeS + 1;
    return held.tallier.tally(kills.filter((kill) => kill.timeS <= upTo));
  }, [units, frames, kills, index]);
  const trails = useMemo(() => (index >= 0 ? trailsOf(frames, trailFrom, index) : new Map<string, [number, number][]>()), [frames, trailFrom, index]);

  const [width, height] = scene.size;
  const r = Math.max(width, height) * 0.0085;
  const [us, them] = scene.sides;
  const counts = (side: string) => frame?.units.filter((unit) => unit.side === side).length ?? 0;
  const kindName = (unit: FrameUnit) => scene.kinds[unit.kind]?.name ?? unit.kind.replaceAll("_", " ");
  const nameOf = (kind: string) => scene.kinds[kind]?.name ?? kind.replaceAll("_", " ");
  const targetsOf = (unit: FrameUnit) => (frame ? (unit.targets ?? []).map((target) => targetLabel(target, frame, nameOf)) : []);
  const seen = new Set(frames.flatMap((item) => item.units.map((unit) => scene.kinds[unit.kind]?.category ?? null)));
  const categories = [...Object.keys(SHAPES), null].filter((category) => seen.has(category));
  const atEnd = timeS >= lastS - 1e-6;

  return (
    <figure className="flex flex-col gap-3">
      <figcaption className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {[us, them].map((side) => (
          <span key={side} className="inline-flex items-center gap-1.5">
            <svg width="10" height="10" aria-hidden>
              <circle cx="5" cy="5" r="4" className={sideClass(side).fill} />
            </svg>
            <span className="font-medium text-foreground">{capitalize(side)}</span>
            {side === us ? "(the network)" : "(the built-in AI)"}
          </span>
        ))}
        {categories.map((category) => (
          <span key={category ?? "other"} className="inline-flex items-center gap-1.5">
            <svg width="14" height="14" viewBox="-7 -7 14 14" aria-hidden>
              <Mark shape={shapeOf(category)} x={0} y={0} r={4.6} className="fill-muted-foreground" />
            </svg>
            {category ? (CATEGORY_LABEL[category] ?? category) : "other"}
          </span>
        ))}
        <span className="inline-flex items-center gap-1.5">
          <svg width="14" height="12" aria-hidden>
            <circle cx="7" cy="6" r="5" className="fill-[#898781]/15 stroke-[#898781]" strokeWidth="1" />
          </svg>
          objective (tinted: who holds it)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="14" height="12" aria-hidden>
            <rect x="1" y="2" width="12" height="3" className={lifeClass(100)} />
            <rect x="1" y="7" width="8" height="2.5" className={AMMO_CLASS} />
          </svg>
          life, ammunition
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="14" height="14" viewBox="-7 -7 14 14" aria-hidden>
            <circle r="2.6" className={sideClass(them).fill} />
            <circle r="5.6" fill="none" strokeWidth="1.4" className={sideClass(us).stroke} />
          </svg>
          ringed: the other side sees it
        </span>
      </figcaption>

      <div className="grid gap-3 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <div className="relative order-1 overflow-hidden rounded-lg border bg-[#ecebe4] lg:order-2 dark:bg-[#22221f]">
          {/* the score, over the map's top */}
          <p className="pointer-events-none absolute inset-x-2 top-2 z-10 mx-auto w-fit max-w-[calc(100%-1rem)] rounded-md bg-background/85 px-2.5 py-1 text-center text-xs text-muted-foreground shadow-sm backdrop-blur-sm tabular-nums sm:text-sm">
            {frame ? (
              <>
                <span className="font-medium text-foreground">
                  {capitalize(us)} {Math.round(frame.scores[us] ?? 0)} · {capitalize(them)} {Math.round(frame.scores[them] ?? 0)}
                </span>{" "}
                points · {counts(us)} vs {counts(them)} units · {frame.phase ?? "…"}
                {frame.result && ` · ${frame.result}`}
              </>
            ) : (
              "Waiting for the first frame…"
            )}
          </p>
          {summing && summary && (
            <div
              className="absolute inset-0 z-20 flex items-center justify-center overflow-auto bg-background/40 p-3 motion-safe:animate-in motion-safe:fade-in"
              role="dialog"
              aria-label="The battle's summary"
            >
              {/* the pointer on the summary itself keeps it (not anywhere on the map: a resting mouse would stop the battles) */}
              <div
                className="w-full max-w-xl"
                onPointerEnter={() => (hoveredRef.current = true)}
                onPointerLeave={() => {
                  hoveredRef.current = false;
                  if (dueRef.current) finish();
                }}
              >
                {summary()}
              </div>
            </div>
          )}
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="mx-auto block h-auto max-h-[70vh] w-full"
            role="img"
            aria-label={
              frame
                ? `The battle at ${clock(frame.timeS)}: ${capitalize(us)} ${counts(us)} units, ${capitalize(them)} ${counts(them)} units; score ${frame.scores[us] ?? 0} to ${frame.scores[them] ?? 0}`
                : "The battle's map"
            }
          >
            <g aria-hidden>
              {scene.forests.map((ring, i) => (
                <polygon key={`f${i}`} points={ring.map((p) => p.join(",")).join(" ")} className="fill-[#5e8c4a]/25 dark:fill-[#5e8c4a]/20" />
              ))}
              {scene.roads.map((road, i) => (
                <polyline
                  key={`r${i}`}
                  points={road.points.map((p) => p.join(",")).join(" ")}
                  fill="none"
                  strokeWidth={Math.max(road.width, 4)}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="stroke-[#c9c7bd] dark:stroke-[#3d3c38]"
                />
              ))}
              {scene.buildings.map((p, i) => (
                <rect key={`b${i}`} x={p[0] - 5} y={p[1] - 5} width="10" height="10" className="fill-[#a8a69c] dark:fill-[#56544e]" />
              ))}
            </g>
            {scene.objectives.map((objective) => {
              const holder = frame?.holders[objective.id] ?? null;
              return (
                <g key={objective.id}>
                  <title>{`Objective ${objective.kind ?? objective.id}: ${holder ? `held by ${holder}` : "nobody holds it"}`}</title>
                  <circle
                    cx={objective.center[0]}
                    cy={objective.center[1]}
                    r={Math.max(objective.radius, r * 2.5)}
                    strokeWidth="1.5"
                    vectorEffect="non-scaling-stroke"
                    strokeDasharray={holder ? undefined : "4 3"}
                    className={`${sideClass(holder).tint} ${sideClass(holder).stroke}`}
                  />
                </g>
              );
            })}
            {scene.entries.map((entry) => (
              <g key={entry.side} aria-hidden>
                <rect x={entry.center[0] - r * 2} y={entry.center[1] - r * 0.6} width={r * 4} height={r * 1.2} className={sideClass(entry.side).fill} opacity="0.5" />
              </g>
            ))}
            <g aria-hidden>
              {[...trails.entries()].map(([key, points]) =>
                points.length > 1 ? (
                  <polyline
                    key={key}
                    points={points.map((p) => p.join(",")).join(" ")}
                    fill="none"
                    strokeWidth="2"
                    vectorEffect="non-scaling-stroke"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity="0.45"
                    className={sideClass(key.split(":")[0]).stroke}
                  />
                ) : null,
              )}
            </g>
            {ranges && (
              <g aria-hidden>
                {frame?.units.map((unit) => {
                  const sight = sightOf(scene, unit);
                  return sight ? (
                    <circle
                      key={`${unit.side}:${unit.id}`}
                      cx={unit.x}
                      cy={unit.y}
                      r={sight}
                      fill="none"
                      strokeWidth="1"
                      strokeDasharray="3 4"
                      vectorEffect="non-scaling-stroke"
                      opacity="0.35"
                      className={sideClass(unit.side).stroke}
                    />
                  ) : null;
                })}
              </g>
            )}
            {aims && (
              <g aria-hidden>
                {frame?.units.flatMap((unit) =>
                  (unit.targets ?? []).map((target, i) => (
                    <TargetLine key={`${unit.side}:${unit.id}:${i}`} from={unit} target={target} r={r} className={sideClass(unit.side)} />
                  )),
                )}
              </g>
            )}
            {shots && frame && <ShotsLayer frame={frame} timeS={timeS} speed={speed} scene={scene} r={r} />}
            {orders && showOrders && (
              <g aria-hidden>
                {frame?.units.map((unit) => {
                  const mark = orders(unit, index);
                  return mark?.goal ? (
                    <line
                      key={`order:${unit.side}:${unit.id}`}
                      x1={unit.x}
                      y1={unit.y}
                      x2={mark.goal[0]}
                      y2={mark.goal[1]}
                      strokeWidth="1"
                      strokeDasharray="2 5"
                      vectorEffect="non-scaling-stroke"
                      opacity="0.55"
                      className={ORDER_LINE[mark.tone]}
                    />
                  ) : null;
                })}
              </g>
            )}
            {frame?.units.map((unit) => (
              <g key={`${unit.side}:${unit.id}`}>
                <title>{unitTitle(unit, kindName(unit), sightOf(scene, unit), unit.side === us ? them : us, targetsOf(unit))}</title>
                {rings && unit.seen && (
                  <circle
                    cx={unit.x}
                    cy={unit.y}
                    r={r * 1.9}
                    fill="none"
                    strokeWidth="1.75"
                    vectorEffect="non-scaling-stroke"
                    className={sideClass(unit.side === us ? them : us).stroke}
                  />
                )}
                <Mark
                  shape={shapeOf(scene.kinds[unit.kind]?.category)}
                  x={unit.x}
                  y={unit.y}
                  r={r}
                  className={`${sideClass(unit.side).fill} stroke-[#ecebe4] dark:stroke-[#22221f]`}
                />
                <LifeBar x={unit.x} y={unit.y - (unit.ammo === undefined ? r * 2 : r * 2.55)} width={r * 2.6} height={r * 0.5} health={unit.health} />
                {unit.ammo !== undefined && <AmmoBar x={unit.x} y={unit.y - r * 2} width={r * 2.6} height={r * 0.38} ammo={unit.ammo} />}
                {names && (
                  <text
                    x={unit.x + r * 1.4}
                    y={unit.y + r * 0.7}
                    fontSize={r * 2}
                    aria-hidden
                    className={`${sideClass(unit.side).fill} stroke-[#ecebe4] dark:stroke-[#22221f]`}
                    strokeWidth={r * 0.5}
                    paintOrder="stroke"
                  >
                    {kindName(unit)}
                  </text>
                )}
                {orders &&
                  showOrders &&
                  (() => {
                    const mark = orders(unit, index);
                    return mark ? (
                      <text
                        x={unit.x}
                        y={unit.y + r * 3.4}
                        fontSize={r * 1.7}
                        textAnchor="middle"
                        aria-hidden
                        className={`${ORDER_TONE[mark.tone]} stroke-[#ecebe4] dark:stroke-[#22221f]`}
                        strokeWidth={r * 0.5}
                        paintOrder="stroke"
                      >
                        {mark.label}
                      </text>
                    ) : null;
                  })()}
              </g>
            ))}
          </svg>
          {units && frame && <UnitsOverlay units={frame.units} scene={scene} labels={{ [us]: capitalize(us), [them]: capitalize(them) }} textClass={sideText} tally={tally} />}
        </div>
        <div className="order-2 flex min-w-0 flex-col gap-4 lg:order-1">
          {aside?.(index)}
          <KillList kills={kills} upTo={atEnd && !live ? Infinity : (frame?.timeS ?? 0)} name={nameOf} />
          <TargetList frame={frame} name={nameOf} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" size="icon-sm" variant="outline" onClick={() => step(-1)} disabled={index <= 0} aria-label="Previous frame (←)">
          <ChevronLeft />
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="outline"
          onClick={() => step(1)}
          disabled={index < 0 || index >= frames.length - 1}
          aria-label="Next frame (→)"
        >
          <ChevronRight />
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            if (!playing && atEnd && !live) setTimeS(0);
            setPlaying((value) => !value);
          }}
          disabled={frames.length === 0}
          aria-label={playing ? "Pause" : "Play"}
        >
          {playing ? <Pause /> : <Play />}
          {playing ? "Pause" : "Play"}
        </Button>
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          Speed
          <select
            className="h-8 rounded-md border bg-background px-2 text-sm text-foreground"
            value={speed}
            onChange={(event) => setSpeed(Number(event.target.value) as (typeof SPEEDS)[number])}
          >
            {SPEEDS.map((value) => (
              <option key={value} value={value}>
                {value}×
              </option>
            ))}
          </select>
        </label>
        <input
          type="range"
          aria-label="Battle time"
          className="min-w-40 flex-1 accent-[#2a78d6]"
          min={0}
          max={Math.max(lastS, 1)}
          step={0.5}
          value={Math.min(timeS, lastS)}
          onChange={(event) => setTimeS(Number(event.target.value))}
        />
        <span className="text-sm tabular-nums">
          {clock(frame?.timeS ?? 0)} <span className="text-muted-foreground">/ {clock(lastS)}{live ? "+" : ""}</span>
        </span>
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <input type="checkbox" checked={names} onChange={(event) => setNames(event.target.checked)} className="accent-[#2a78d6]" />
          Names
        </label>
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <input type="checkbox" checked={ranges} onChange={(event) => setRanges(event.target.checked)} className="accent-[#2a78d6]" />
          View range
        </label>
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <input type="checkbox" checked={rings} onChange={(event) => setRings(event.target.checked)} className="accent-[#2a78d6]" />
          Seen
        </label>
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <input type="checkbox" checked={aims} onChange={(event) => setAims(event.target.checked)} className="accent-[#2a78d6]" />
          Targets
        </label>
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <input type="checkbox" checked={shots} onChange={(event) => setShots(event.target.checked)} className="accent-[#2a78d6]" />
          Shots
        </label>
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <input type="checkbox" checked={units} onChange={(event) => setUnits(event.target.checked)} className="accent-[#2a78d6]" />
          Units
        </label>
        {orders && (
          <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <input type="checkbox" checked={showOrders} onChange={(event) => setShowOrders(event.target.checked)} className="accent-[#2a78d6]" />
            Orders
          </label>
        )}
      </div>
    </figure>
  );
}

/** the lines a list shows folded: its box always this high, so the card doesn't move as the battle plays */
const LINES_FOLDED = 6;

/**
 * A list of one-line rows in a box `LINES_FOLDED` lines high whatever it holds (none, a few, many: no layout shift as
 * the playhead moves), its first rows; "Show all" opens it to every row (scrolling past 60 % of the screen's
 * height), a choice of the person's. Each row is cut to one line, its whole text in its title.
 */
export function FoldedList({
  label,
  heading,
  rows,
  empty,
  ordered = false,
}: {
  label: string;
  heading: ReactNode;
  rows: { key: string; title: string; content: ReactNode }[];
  empty: string;
  ordered?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const shown = open ? rows : rows.slice(0, LINES_FOLDED);
  const List = ordered ? "ol" : "ul";
  return (
    <section aria-label={label} className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="min-w-0 truncate text-sm font-medium">{heading}</h3>
        {rows.length > LINES_FOLDED && (
          <button type="button" className="shrink-0 text-xs text-muted-foreground underline-offset-2 hover:underline" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? `Show ${LINES_FOLDED}` : `Show all (${rows.length})`}
          </button>
        )}
      </div>
      {/* 6 rows of 1rem, 5 gaps of 0.125rem, 0.5rem of padding each side and a 1px border: 7.75rem */}
      <List className={`flex flex-col gap-0.5 rounded-md border p-2 text-xs ${open ? "max-h-[60vh] min-h-[7.75rem] overflow-y-auto" : "h-[7.75rem] overflow-hidden"}`}>
        {rows.length === 0 ? (
          <li className="h-4 truncate leading-4 text-muted-foreground">{empty}</li>
        ) : (
          shown.map((row) => (
            <li key={row.key} className="h-4 shrink-0 truncate leading-4" title={row.title}>
              {row.content}
            </li>
          ))
        )}
      </List>
    </section>
  );
}

/**
 * Who destroyed whom, up to the playhead, newest first (the game's report; a kill nobody is credited with says so).
 * Always shown, so the layout doesn't jump when the first kill comes: left of the map on wide screens (#418).
 */
function KillList({ kills, upTo, name }: { kills: BattleKill[]; upTo: number; name: (kind: string) => string }) {
  const shown = kills.filter((kill) => kill.timeS <= upTo);
  const bySide = (side: string) => shown.filter((kill) => kill.killer?.side === side).length;
  const sides = [...new Set(kills.flatMap((kill) => [kill.victim.side, kill.killer?.side ?? kill.victim.side]))];
  const text = (who: { side: string; id: number | null; kind: string }) => `${capitalize(who.side)} ${name(who.kind)}${who.id !== null ? ` #${who.id}` : ""}`;
  const unit = (who: { side: string; id: number | null; kind: string }) => (
    <span className={sideText(who.side)}>
      {capitalize(who.side)} {name(who.kind)}
      {who.id !== null && <span className="text-muted-foreground"> #{who.id}</span>}
    </span>
  );
  const rows = [...shown].reverse().map((kill, index) => ({
    key: `${kill.tick}:${kill.victim.side}:${kill.victim.id ?? index}`,
    title: `${clock(kill.timeS)} ${kill.killer ? `${text(kill.killer)} destroyed ${text(kill.victim)}` : `${text(kill.victim)} was destroyed (nobody credited)`}`,
    content: (
      <>
        <span className="tabular-nums text-muted-foreground">{clock(kill.timeS)}</span>{" "}
        {kill.killer ? (
          <>
            {unit(kill.killer)} <span className="text-muted-foreground">destroyed</span> {unit(kill.victim)}
          </>
        ) : (
          <>
            {unit(kill.victim)} <span className="text-muted-foreground">was destroyed (nobody credited)</span>
          </>
        )}
      </>
    ),
  }));
  return (
    <FoldedList
      label="Kills, newest first"
      ordered
      heading={
        <>
          Kills
          {sides.length > 0 && <span className="font-normal text-muted-foreground"> · {sides.map((side) => `${capitalize(side)} ${bySide(side)}`).join(" · ")}</span>}
        </>
      }
      rows={rows}
      empty="None yet at this point of the battle."
    />
  );
}

/**
 * Who aims at whom in the frame shown (#425): every unit's weapons' targets, ours first. A contact is an enemy
 * detected but not identified; a point on the ground is a place fired on (artillery, smoke).
 */
function TargetList({ frame, name }: { frame: BattleFrame | null; name: (kind: string) => string }) {
  const aiming = (frame?.units ?? []).filter((unit) => (unit.targets ?? []).length > 0);
  const text = (who: { side: string; id: number; kind: string }) => `${capitalize(who.side)} ${name(who.kind)} #${who.id}`;
  const unit = (who: { side: string; id: number; kind: string }) => (
    <span className={sideText(who.side)}>
      {capitalize(who.side)} {name(who.kind)}
      <span className="text-muted-foreground"> #{who.id}</span>
    </span>
  );
  const rows = aiming.flatMap((shooter) =>
    (shooter.targets ?? []).map((target, i) => {
      const victim = target.kind === "unit" ? frame!.units.find((item) => item.side === target.side && item.id === target.id) : undefined;
      const aimedAt = victim ? text(victim) : targetLabel(target, frame!, name);
      return {
        key: `${shooter.side}:${shooter.id}:${i}`,
        title: `${text(shooter)} → ${aimedAt}`,
        content: (
          <>
            {unit(shooter)} <span className="text-muted-foreground">→</span> {victim ? unit(victim) : <span className="text-muted-foreground">{aimedAt}</span>}
          </>
        ),
      };
    }),
  );
  return (
    <FoldedList
      label="Targeting now"
      heading={
        <>
          Targeting now
          {frame && <span className="font-normal text-muted-foreground"> · at {clock(frame.timeS)}</span>}
        </>
      }
      rows={rows}
      empty="No weapon aims at anything in this frame."
    />
  );
}
