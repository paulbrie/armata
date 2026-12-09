"use client";

import { useEffect, useRef, useState } from "react";
import { useDeepSubject } from "subjecto/react";
import { cn } from "@/lib/utils";
import { $lite } from "@/store/subjects";
import { liteWatchFrames } from "@/store/actions/lite";
import { ZONE_NAMES } from "@/lib/lite/armata/commander-net";
import { ARMATA_KINDS as KINDS, type ArmataKind } from "@/lib/lite/armata/kinds";
import type { WatchFrame } from "@/lib/lite/armata/watch";
import type { CommanderNote } from "@/lib/lite/armata/explain";

/**
 * #733, the chain of command in the battle on screen, at the replay's frame: West's commander, its order to each kind
 * (a zone and a stance, drawn as a link to the zone: as thick as the kind's units, coloured by the stance), and what
 * each unit's own network made of it (a pip per unit: going, holding, engaging, falling back). When the commander
 * speaks, its new orders travel down the links to the kinds they change, then on to their zones.
 */

const W = 900;
const ROW = 46;
const TOP = 18;
const H = TOP * 2 + ROW * KINDS.length;
const COMMANDER = { x: 78, y: H / 2 };
const KIND_X = 250;
const KIND_W = 250;
const ZONE_X = 700;
const ZONE_W = 170;
/** a decision this recent (seconds of battle) still sends its orders down the links */
const FRESH_S = 4;
const NEAR_M = 200;

const KIND_LABEL: Record<ArmataKind, string> = {
  infantry: "Infantry",
  tank: "Tanks",
  helicopter: "Helicopters",
  transport: "IFVs",
  artillery: "Artillery",
  airDefense: "Air defence",
  supply: "Supply",
  aircraft: "Jets",
};

/** the stance's colours, as the battle map writes the orders */
const STANCE = {
  attack: { stroke: "stroke-[#c2410c] dark:stroke-[#fb923c]", fill: "fill-[#c2410c] dark:fill-[#fb923c]", chip: "bg-[#c2410c]/15 text-[#c2410c] dark:bg-[#fb923c]/15 dark:text-[#fb923c]" },
  balanced: { stroke: "stroke-[#57534e] dark:stroke-[#d6d3d1]", fill: "fill-[#57534e] dark:fill-[#d6d3d1]", chip: "bg-muted text-muted-foreground" },
  survival: { stroke: "stroke-[#15803d] dark:stroke-[#4ade80]", fill: "fill-[#15803d] dark:fill-[#4ade80]", chip: "bg-[#15803d]/15 text-[#15803d] dark:bg-[#4ade80]/15 dark:text-[#4ade80]" },
} as const;
const toneOf = (stance: number) => (stance > 0.2 ? "attack" : stance < -0.2 ? "survival" : "balanced");

/** each unit's own choice: a colour (validated: categorical, light and dark) and a shape (colour is never alone) */
const CHOICES = [
  { id: "go", label: "going", fill: "fill-[#1baf7a] dark:fill-[#199e70]", match: ["go", "ride"] },
  { id: "hold", label: "holding", fill: "fill-[#6250d6] dark:fill-[#9085e9]", match: ["hold", "cover", "serve", "repair"] },
  { id: "engage", label: "engaging", fill: "fill-[#e87ba4] dark:fill-[#d55181]", match: ["engage"] },
  { id: "back", label: "falling back", fill: "fill-[#eda100] dark:fill-[#c98500]", match: ["back"] },
] as const;
const choiceOf = (intent: string) => CHOICES.find((choice) => (choice.match as readonly string[]).includes(intent)) ?? CHOICES[0];

function Pip({ x, y, choice }: { x: number; y: number; choice: (typeof CHOICES)[number] }) {
  const r = 3.6;
  if (choice.id === "go") return <circle cx={x} cy={y} r={r} className={choice.fill} />;
  if (choice.id === "hold") return <rect x={x - r} y={y - r} width={r * 2} height={r * 2} rx={1} className={choice.fill} />;
  if (choice.id === "engage") return <polygon points={`${x},${y - r * 1.3} ${x + r * 1.3},${y} ${x},${y + r * 1.3} ${x - r * 1.3},${y}`} className={choice.fill} />;
  return <polygon points={`${x - r * 1.2},${y - r} ${x + r * 1.2},${y - r} ${x},${y + r * 1.1}`} className={choice.fill} />;
}

/**
 * An order on its way: a dot along `path`, after `delayMs`, for `durationMs` (mounted with the commander's word, keyed
 * by it: a new word starts it again). Driven by the frame clock (SMIL would time it from when the drawing appeared, not
 * from the word); none under reduced motion.
 */
function Packet({ path, delayMs = 0, durationMs = 1100, className }: { path: string; delayMs?: number; durationMs?: number; className: string }) {
  const track = useRef<SVGPathElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const line = track.current;
    if (!line || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const length = line.getTotalLength();
    const start = performance.now() + delayMs;
    let frame = requestAnimationFrame(function step(now) {
      const t = (now - start) / durationMs;
      if (t > 1) {
        setAt(null);
        return;
      }
      if (t >= 0) {
        // ease in and out along the link
        const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
        const point = line.getPointAtLength(eased * length);
        setAt({ x: point.x, y: point.y });
      }
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [delayMs, durationMs]);
  return (
    <>
      <path ref={track} d={path} fill="none" stroke="none" />
      {at && <circle cx={at.x} cy={at.y} r={4.5} className={className} />}
    </>
  );
}

const curve = (x1: number, y1: number, x2: number, y2: number) => {
  const mid = (x1 + x2) / 2;
  return `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`;
};

/** The frame at the replay's position (the last at or before it). */
function frameAt(frames: readonly WatchFrame[], shown: number): WatchFrame | null {
  // (the latest at or before it: frames come in time order)
  let found: WatchFrame | null = null;
  for (const frame of frames) {
    if (frame.fightingS > shown + 0.01) break;
    found = frame;
  }
  return found;
}

/** The training's battle on screen: West's chain of command. */
export function ChainOfCommand() {
  // the frames' count and the replay's position: it redraws as either moves
  useDeepSubject($lite, "watch/frames");
  const [shown] = useDeepSubject($lite, "watch/shown");
  const [notes] = useDeepSubject($lite, "watch/notes");
  return <ChainOfCommandView frames={liteWatchFrames()} shown={shown} notes={notes} />;
}

/**
 * A side's chain of command at the replay's frame (`shown`, seconds of fighting): its commander's orders (`notes`: its
 * words, which send the orders down the links) to each kind and each unit's choice (#733: the home page's too, either
 * side whose networks play).
 */
export function ChainOfCommandView({ frames, shown, notes, side = "blue" }: { frames: readonly WatchFrame[]; shown: number; notes: readonly CommanderNote[]; side?: "blue" | "red" }) {
  const frame = frameAt(frames, shown);
  const west = frame?.sides[side];
  if (!frame || !west) return <p className="text-sm text-muted-foreground">The chain of command shows once the battle on screen has begun.</p>;
  const enemySide = side === "blue" ? "red" : "blue";

  // each kind's units on the field, and what each chose
  const units = KINDS.map((kind) => Object.values(west.units).filter((unit) => unit.kind === kind));
  const zones = west.zones.slice(0, 3);
  const zoneY = (zone: number) => TOP + ((zone + 0.5) * (H - TOP * 2)) / Math.max(1, zones.length);
  const ours = frame.units.filter((unit) => unit.side === side);
  const theirs = frame.units.filter((unit) => unit.side === enemySide);
  const near = (list: typeof ours, center: readonly number[]) => list.filter((unit) => Math.hypot(unit.x - center[0]!, unit.y - center[1]!) <= NEAR_M).length;
  // the commander's latest word, if recent: the kinds it changed get their order sent down again
  const latest = notes.filter((note) => note.timeS <= shown + 0.01).at(-1) ?? null;
  const fresh = latest && shown - latest.timeS <= FRESH_S ? latest : null;
  const sent = new Set(fresh?.lines.filter((line) => line.tag === "zone" || line.tag === "stance").map((line) => line.kind) ?? []);
  const bought = new Set(fresh?.lines.filter((line) => line.tag === "buy" || line.tag === "counter").map((line) => line.kind) ?? []);
  const kindY = (k: number) => TOP + k * ROW + ROW / 2;

  return (
    <figure className="flex flex-col gap-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={describe(units, west, zones)}>
        <defs>
          <radialGradient id="coc-commander" cx="40%" cy="35%" r="70%">
            <stop offset="0%" stopColor="var(--knob-cap-hi)" />
            <stop offset="100%" stopColor="var(--knob-cap-lo)" />
          </radialGradient>
        </defs>

        {/* commander → each kind: its order */}
        {KINDS.map((kind, k) => {
          const fielded = units[k]!.length > 0;
          const path = curve(COMMANDER.x + 34, COMMANDER.y, KIND_X, kindY(k));
          const tone = toneOf(west.orders[k]?.stance ?? 0);
          return (
            <g key={kind}>
              <path d={path} fill="none" strokeWidth={sent.has(kind) ? 2.2 : 1.2} className={cn(sent.has(kind) ? STANCE[tone].stroke : "stroke-border", !fielded && "opacity-40")} />
              {sent.has(kind) && (
                // the order on its way (a new word: keyed by its time, so it travels again)
                <Packet key={`${fresh!.timeS}-${kind}`} path={path} className={STANCE[tone].fill} />
              )}
            </g>
          );
        })}

        {/* each kind → the zones its units are sent to (#733: split across them, or all to one): as thick as the units
            there, in its stance's colour */}
        {KINDS.map((kind, k) => {
          const order = west.orders[k];
          if (!units[k]!.length || !order) return null;
          const tone = toneOf(order.stance);
          const byZone = zones.map((_, z) => units[k]!.filter((unit) => (unit.zone ?? order.zone) === z).length);
          return (
            <g key={kind}>
              {byZone.map((count, z) => {
                if (!count) return null;
                const path = curve(KIND_X + KIND_W, kindY(k), ZONE_X, zoneY(z));
                return (
                  <g key={z}>
                    <path d={path} fill="none" strokeWidth={Math.min(14, 1.5 + count * 2)} strokeLinecap="round" className={cn(STANCE[tone].stroke, "opacity-55")} />
                    {sent.has(kind) && (
                      // then on from the kind to its zones
                      <Packet key={`${fresh!.timeS}-${kind}-zone-${z}`} path={path} delayMs={1000} className={STANCE[tone].fill} />
                    )}
                  </g>
                );
              })}
            </g>
          );
        })}

        {/* the commander */}
        <g>
          {fresh && <circle key={fresh.timeS} cx={COMMANDER.x} cy={COMMANDER.y} r={34} className="fill-primary/20 motion-safe:animate-ping" style={{ transformOrigin: `${COMMANDER.x}px ${COMMANDER.y}px` }} />}
          <circle cx={COMMANDER.x} cy={COMMANDER.y} r={34} fill="url(#coc-commander)" className="stroke-primary" strokeWidth={2} />
          {/* a crown */}
          <path
            d={`M${COMMANDER.x - 14},${COMMANDER.y + 6} L${COMMANDER.x - 16},${COMMANDER.y - 9} L${COMMANDER.x - 7},${COMMANDER.y - 2} L${COMMANDER.x},${COMMANDER.y - 13} L${COMMANDER.x + 7},${COMMANDER.y - 2} L${COMMANDER.x + 16},${COMMANDER.y - 9} L${COMMANDER.x + 14},${COMMANDER.y + 6} Z`}
            className="fill-primary"
          />
          <text x={COMMANDER.x} y={COMMANDER.y + 52} textAnchor="middle" className="fill-foreground text-[13px] font-semibold">
            Commander
          </text>
          <text x={COMMANDER.x} y={COMMANDER.y + 68} textAnchor="middle" className="fill-muted-foreground text-[11px] tabular-nums">
            {Math.round(west.credits)} credits
          </text>
        </g>

        {/* the kinds: their units, what each chose */}
        {KINDS.map((kind, k) => {
          const list = units[k]!;
          const order = west.orders[k];
          const tone = toneOf(order?.stance ?? 0);
          const y = kindY(k);
          return (
            <g key={kind} className={cn(!list.length && "opacity-40")}>
              <rect x={KIND_X} y={y - 18} width={KIND_W} height={36} rx={8} className={cn("fill-card stroke-border", sent.has(kind) && STANCE[tone].stroke)} strokeWidth={sent.has(kind) ? 2 : 1} />
              <text x={KIND_X + 10} y={y - 3} className="fill-foreground text-[12px] font-medium">
                {KIND_LABEL[kind]}
                <tspan className="fill-muted-foreground font-normal tabular-nums"> ×{list.length}</tspan>
                {bought.has(kind) && <tspan className="fill-[#15803d] dark:fill-[#4ade80]"> +1 ordered</tspan>}
              </text>
              {list.length > 0 && order && (
                <text x={KIND_X + KIND_W - 10} y={y - 3} textAnchor="end" className={cn("text-[11px]", STANCE[tone].fill)}>
                  {new Set(list.map((unit) => unit.zone ?? order.zone)).size > 1 ? "split" : ZONE_NAMES[list[0]?.zone ?? order.zone]} · {tone}
                </text>
              )}
              {list.slice(0, 22).map((unit, index) => (
                <Pip key={index} x={KIND_X + 14 + index * 10.5} y={y + 9} choice={choiceOf(unit.intent)} />
              ))}
              {list.length > 22 && (
                <text x={KIND_X + KIND_W - 10} y={y + 12} textAnchor="end" className="fill-muted-foreground text-[10px]">
                  +{list.length - 22}
                </text>
              )}
            </g>
          );
        })}

        {/* the zones: who holds each, who's near */}
        {zones.map((zone, z) => {
          const holder = frame.holders[zone.id];
          const y = zoneY(z);
          return (
            <g key={zone.id}>
              <rect
                x={ZONE_X}
                y={y - 34}
                width={ZONE_W}
                height={68}
                rx={10}
                strokeWidth={holder ? 2 : 1}
                className={cn("fill-card", holder === "blue" ? "stroke-[#2a78d6] dark:stroke-[#3987e5]" : holder === "red" ? "stroke-[#e34948] dark:stroke-[#e66767]" : "stroke-border")}
              />
              <text x={ZONE_X + 12} y={y - 12} className="fill-foreground text-[13px] font-semibold">
                {`${ZONE_NAMES[z]!.charAt(0).toUpperCase()}${ZONE_NAMES[z]!.slice(1)} zone`}
              </text>
              <text x={ZONE_X + 12} y={y + 5} className="fill-muted-foreground text-[11px]">
                {holder === side ? "held by us" : holder === enemySide ? "held by the enemy" : "nobody's"}
              </text>
              <text x={ZONE_X + 12} y={y + 21} className="fill-muted-foreground text-[11px] tabular-nums">
                near: {near(ours, zone.center)} ours · {near(theirs, zone.center)} theirs
              </text>
            </g>
          );
        })}
      </svg>
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {(["attack", "balanced", "survival"] as const).map((tone) => (
          <span key={tone} className="inline-flex items-center gap-1.5">
            <svg width="18" height="6" aria-hidden>
              <line x1="1" y1="3" x2="17" y2="3" strokeWidth="3" strokeLinecap="round" className={STANCE[tone].stroke} />
            </svg>
            {tone}
          </span>
        ))}
        <span aria-hidden>·</span>
        {CHOICES.map((choice) => (
          <span key={choice.id} className="inline-flex items-center gap-1">
            <svg width="10" height="10" viewBox="-5 -5 10 10" aria-hidden>
              <Pip x={0} y={0} choice={choice} />
            </svg>
            {choice.label}
          </span>
        ))}
        <span>· a link&apos;s width: the kind&apos;s units</span>
      </figcaption>
    </figure>
  );
}

/** The chain in words, for a screen reader. */
function describe(units: { intent: string }[][], west: NonNullable<WatchFrame["sides"][string]>, zones: { id: string }[]): string {
  const parts = KINDS.flatMap((kind, k) => {
    const list = units[k]!;
    const order = west.orders[k];
    if (!list.length || !order) return [];
    const choices = CHOICES.map((choice) => ({ choice, n: list.filter((unit) => choiceOf(unit.intent) === choice).length }))
      .filter((each) => each.n)
      .map((each) => `${each.n} ${each.choice.label}`)
      .join(", ");
    return [`${KIND_LABEL[kind]} (${list.length}) to the ${ZONE_NAMES[order.zone]} zone, ${toneOf(order.stance)}: ${choices}`];
  });
  return `The commander's orders to ${zones.length} zones: ${parts.join("; ") || "no units yet"}.`;
}
