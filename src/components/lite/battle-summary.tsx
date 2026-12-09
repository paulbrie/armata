"use client";

import { Trophy } from "lucide-react";
import type { BattleScene } from "@/lib/armata/sim/frames";
import type { WatchFrame } from "@/lib/lite/armata/watch";

/**
 * #733, a battle's summary, over its map a moment when the replay ends: who won, what each side destroyed and lost,
 * what refunds brought back, the points over time and each side's units on the field by type over time.
 */

/** the sides as the battle draws them (West blue, East red): categorical slots 1 and 8 */
const SIDE = {
  blue: { line: "stroke-[#2a78d6] dark:stroke-[#3987e5]", dot: "bg-[#2a78d6] dark:bg-[#3987e5]", name: "West" },
  red: { line: "stroke-[#e34948] dark:stroke-[#e66767]", dot: "bg-[#e34948] dark:bg-[#e66767]", name: "East" },
} as const;

/** the shop's categories, in a fixed order, on the categorical slots after the sides' (2–7; validated light and dark) */
const TYPES = [
  { category: "inf", label: "Infantry", fill: "fill-[#eb6834] dark:fill-[#d95926]", dot: "bg-[#eb6834] dark:bg-[#d95926]" },
  { category: "rec", label: "Recon", fill: "fill-[#1baf7a] dark:fill-[#199e70]", dot: "bg-[#1baf7a] dark:bg-[#199e70]" },
  { category: "veh", label: "Vehicles", fill: "fill-[#eda100] dark:fill-[#c98500]", dot: "bg-[#eda100] dark:bg-[#c98500]" },
  { category: "hel", label: "Helicopters", fill: "fill-[#e87ba4] dark:fill-[#d55181]", dot: "bg-[#e87ba4] dark:bg-[#d55181]" },
  { category: "air", label: "Jets", fill: "fill-[#008300] dark:fill-[#008300]", dot: "bg-[#008300] dark:bg-[#008300]" },
  { category: "sup", label: "Support", fill: "fill-[#6250d6] dark:fill-[#9085e9]", dot: "bg-[#6250d6] dark:bg-[#9085e9]" },
] as const;

const W = 240;
const H = 72;
/** frames drawn at most (a 15-minute battle has ~900) */
const POINTS = 120;

const sample = (frames: readonly WatchFrame[]) => {
  const every = Math.max(1, Math.ceil(frames.length / POINTS));
  return frames.filter((_, index) => index % every === 0 || index === frames.length - 1);
};

export interface BattleSummaryData {
  winner: "blue" | "red" | null;
  score: { blue: number; red: number };
  destroyed: number;
  lost: number;
  reimbursed: { blue: number; red: number };
  /** seconds of battle, and each side's points, at the frames drawn */
  points: { t: number; blue: number; red: number }[];
  /** each side's units on the field by type (`TYPES` order), at the frames drawn */
  units: Record<"blue" | "red", { t: number; counts: number[] }[]>;
}

/** The summary of a battle that's over, from its frames (West: blue). */
export function battleSummaryOf(frames: readonly WatchFrame[], scene: Pick<BattleScene, "kinds">): BattleSummaryData | null {
  const last = frames.at(-1);
  if (!last) return null;
  const score = { blue: Math.round(last.scores.blue ?? 0), red: Math.round(last.scores.red ?? 0) };
  const winner = last.result === "blue" || last.result === "red" ? last.result : score.blue > score.red ? "blue" : score.red > score.blue ? "red" : null;
  const drawn = sample(frames);
  const typeOf = (kind: string) => TYPES.findIndex((type) => type.category === (scene.kinds[kind]?.category ?? "veh"));
  const unitsOf = (side: "blue" | "red") =>
    drawn.map((frame) => {
      const counts = TYPES.map(() => 0);
      for (const unit of frame.units) {
        if (unit.side !== side) continue;
        const index = typeOf(unit.kind);
        counts[index < 0 ? 2 : index]! += 1;
      }
      return { t: frame.timeS, counts };
    });
  const west = last.sides.blue;
  return {
    winner,
    score,
    destroyed: west?.destroyed ?? last.kills.filter((kill) => kill.victim.side === "red").length,
    lost: west?.lost ?? last.kills.filter((kill) => kill.victim.side === "blue").length,
    reimbursed: { blue: last.ledgers.blue?.reimbursed ?? 0, red: last.ledgers.red?.reimbursed ?? 0 },
    points: drawn.map((frame) => ({ t: frame.timeS, blue: frame.scores.blue ?? 0, red: frame.scores.red ?? 0 })),
    units: { blue: unitsOf("blue"), red: unitsOf("red") },
  };
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

function PointsChart({ data }: { data: BattleSummaryData }) {
  const t0 = data.points[0]?.t ?? 0;
  const t1 = Math.max(t0 + 1, data.points.at(-1)?.t ?? 1);
  const top = Math.max(1, ...data.points.map((point) => Math.max(point.blue, point.red)));
  const x = (t: number) => ((t - t0) / (t1 - t0)) * W;
  const y = (value: number) => H - 2 - (value / top) * (H - 6);
  const path = (side: "blue" | "red") => data.points.map((point, index) => `${index ? "L" : "M"}${x(point.t).toFixed(1)},${y(point[side]).toFixed(1)}`).join("");
  return (
    <figure className="flex flex-col gap-1">
      <figcaption className="text-xs text-muted-foreground">Points</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`Points over the battle: West ${data.score.blue}, East ${data.score.red} at the end`}>
        <line x1={0} x2={W} y1={H - 2} y2={H - 2} className="stroke-border" strokeWidth={1} />
        {(["red", "blue"] as const).map((side) => (
          <path key={side} d={path(side)} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className={SIDE[side].line} />
        ))}
      </svg>
      <div className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
        <span>{clock(t0)}</span>
        <span>{clock(t1)}</span>
      </div>
    </figure>
  );
}

/** One side's units on the field by type, stacked (a 1 px surface gap between the layers). */
function UnitsChart({ side, rows, top, live }: { side: "blue" | "red"; rows: BattleSummaryData["units"]["blue"]; top: number; live: boolean }) {
  const t0 = rows[0]?.t ?? 0;
  const t1 = Math.max(t0 + 1, rows.at(-1)?.t ?? 1);
  const x = (t: number) => ((t - t0) / (t1 - t0)) * W;
  const y = (value: number) => H - 2 - (value / top) * (H - 6);
  const layers = TYPES.map((_, index) => {
    const below = rows.map((row) => row.counts.slice(0, index).reduce((sum, count) => sum + count, 0));
    const upTo = rows.map((row, r) => below[r]! + row.counts[index]!);
    const upper = rows.map((row, r) => `${r ? "L" : "M"}${x(row.t).toFixed(1)},${y(upTo[r]!).toFixed(1)}`).join("");
    const lower = rows
      .map((row, r) => [x(row.t), y(below[r]!)] as const)
      .reverse()
      .map(([px, py]) => `L${px.toFixed(1)},${py.toFixed(1)}`)
      .join("");
    return `${upper}${lower}Z`;
  });
  const end = rows.at(-1)?.counts ?? [];
  return (
    <figure className="flex flex-col gap-1">
      <figcaption className="text-xs text-muted-foreground">
        {SIDE[side].name}&apos;s units by type ({end.reduce((sum, count) => sum + count, 0)} {live ? "now" : "at the end"})
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${SIDE[side].name}'s units on the field by type at the end: ${TYPES.map((type, index) => `${type.label} ${end[index] ?? 0}`).join(", ")}`}>
        <line x1={0} x2={W} y1={H - 2} y2={H - 2} className="stroke-border" strokeWidth={1} />
        {layers.map((d, index) => (
          <path key={TYPES[index]!.category} d={d} className={`${TYPES[index]!.fill} stroke-card`} strokeWidth={1} />
        ))}
      </svg>
    </figure>
  );
}

/**
 * The summary: over the map when a battle ends, or (`live`, #733) the Battle charts widget as the replay plays (the
 * frames up to the one shown; a plain panel, its header the time and the score so far).
 */
export function BattleSummary({ data, live = null }: { data: BattleSummaryData; live?: { timeS: number } | null }) {
  const top = Math.max(1, ...(["blue", "red"] as const).flatMap((side) => data.units[side].map((row) => row.counts.reduce((sum, count) => sum + count, 0))));
  const ends = (side: "blue" | "red") => data.units[side].at(-1)?.counts ?? [];
  return (
    <div className={live ? "flex w-full flex-col gap-3" : "flex w-full max-w-xl flex-col gap-3 rounded-xl border bg-card/95 p-4 text-card-foreground shadow-lg backdrop-blur-sm"}>
      <div className="flex items-center gap-2">
        <Trophy aria-hidden className="size-5 text-muted-foreground" />
        <p className={live ? "text-sm font-semibold tabular-nums" : "text-lg font-semibold"}>
          {live
            ? `${clock(live.timeS)} · ${data.score.blue > data.score.red ? "West leads" : data.score.red > data.score.blue ? "East leads" : "Level"} · ${data.score.blue}–${data.score.red}`
            : `${data.winner ? `${SIDE[data.winner].name} won` : "A draw"} · ${data.score.blue}–${data.score.red}`}
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm tabular-nums sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted-foreground">West destroyed</dt>
          <dd className="font-medium">{data.destroyed}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">West lost</dt>
          <dd className="font-medium">{data.lost}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Refunded to West</dt>
          <dd className="font-medium">{data.reimbursed.blue} cr</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Refunded to East</dt>
          <dd className="font-medium">{data.reimbursed.red} cr</dd>
        </div>
      </dl>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex flex-col gap-1">
          <PointsChart data={data} />
          <div className="flex gap-3 text-xs">
            {(["blue", "red"] as const).map((side) => (
              <span key={side} className="inline-flex items-center gap-1">
                <span aria-hidden className={`inline-block h-0.5 w-3 rounded ${SIDE[side].dot}`} /> {SIDE[side].name} {data.score[side]}
              </span>
            ))}
          </div>
        </div>
        <UnitsChart side="blue" rows={data.units.blue} top={top} live={!!live} />
        <UnitsChart side="red" rows={data.units.red} top={top} live={!!live} />
      </div>
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs" aria-label="Units on the field at the end, by type">
        <li className="text-muted-foreground">{live ? "Now" : "At the end"}, West · East:</li>
        {TYPES.map((type, index) => (
          <li key={type.category} className="inline-flex items-center gap-1">
            <span aria-hidden className={`inline-block size-2.5 rounded-sm ${type.dot}`} />
            {type.label} <span className="text-muted-foreground tabular-nums">{ends("blue")[index] ?? 0} · {ends("red")[index] ?? 0}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
