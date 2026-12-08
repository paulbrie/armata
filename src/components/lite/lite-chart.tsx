"use client";

import { useId, useMemo, useState } from "react";
import type { GenerationStats } from "@/lib/lite/trainer";

/**
 * #469, the lite training's progress, one point per generation: the evaluation reward (the networks as they stand,
 * on the evaluation maps) and the mean reward of that generation's battles, both per unit (one y-axis). A
 * crosshair readout, a legend with direct labels at the line ends, the numbers in a table below. Colours: the lab
 * chart's (the reference palette's first two categorical slots, light and dark steps).
 */

const SERIES = [
  { key: "evalReward", label: "Evaluation", className: "stroke-[#2a78d6] dark:stroke-[#3987e5]", dot: "fill-[#2a78d6] dark:fill-[#3987e5]" },
  { key: "meanReward", label: "Battles' mean", className: "stroke-[#eb6834] dark:stroke-[#d95926]", dot: "fill-[#eb6834] dark:fill-[#d95926]" },
] as const;

const fmt = (value: number) => (Math.round(value * 10) / 10).toFixed(1);
const W = 640;
const H = 220;
const PAD = { top: 12, right: 136, bottom: 28, left: 48 };

function niceTicks(min: number, max: number, count = 4): number[] {
  const span = max - min || 1;
  const step = 10 ** Math.floor(Math.log10(span / count));
  const nice = [1, 2, 5, 10].map((factor) => factor * step).find((value) => span / value <= count) ?? step * 10;
  const ticks: number[] = [];
  for (let value = Math.ceil(min / nice) * nice; value <= max + 1e-9; value += nice) ticks.push(Math.round(value * 1e6) / 1e6);
  return ticks;
}

export function LiteChart({ history }: { history: GenerationStats[] }) {
  const [hover, setHover] = useState<number | null>(null);
  // the table only while open: a thousand rows redrawn at each update otherwise
  const [tableOpen, setTableOpen] = useState(false);
  const titleId = useId();

  const geometry = useMemo(() => {
    const values = history.flatMap((line) => SERIES.map((series) => line[series.key]));
    let min = Math.min(0, ...values);
    let max = Math.max(0, ...values);
    if (max - min < 1) [min, max] = [min - 0.5, max + 0.5];
    const ticks = niceTicks(min, max);
    min = Math.min(min, ticks[0] ?? min);
    max = Math.max(max, ticks.at(-1) ?? max);
    const g0 = history[0]?.generation ?? 0;
    const g1 = Math.max(history.at(-1)?.generation ?? 1, g0 + 1);
    const x = (gen: number) => PAD.left + ((gen - g0) / (g1 - g0)) * (W - PAD.left - PAD.right);
    const y = (value: number) => PAD.top + (1 - (value - min) / (max - min)) * (H - PAD.top - PAD.bottom);
    return { ticks, x, y, g0, g1 };
  }, [history]);

  if (history.length === 0) return <p className="text-sm text-muted-foreground">The chart starts with the first generation.</p>;

  const { ticks, x, y, g0, g1 } = geometry;
  const last = history.at(-1)!;
  const shown = hover === null ? null : history[hover];
  const xTicks = niceTicks(g0, g1, 5).filter((gen) => Number.isInteger(gen));
  const ends = SERIES.map((series) => ({ series, y: y(last[series.key]) })).sort((a, b) => a.y - b.y);
  for (let index = 1; index < ends.length; index++) ends[index]!.y = Math.max(ends[index]!.y, ends[index - 1]!.y + 15);
  // a long run: every point would be a sliver; the polyline only needs a few hundred
  const every = Math.max(1, Math.floor(history.length / 400));
  const drawn = history.filter((_, index) => index % every === 0 || index === history.length - 1);

  const onPointer = (event: React.PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - rect.left) / rect.width) * W;
    const gen = g0 + ((px - PAD.left) / (W - PAD.left - PAD.right)) * (g1 - g0);
    let nearest = 0;
    history.forEach((line, index) => {
      if (Math.abs(line.generation - gen) < Math.abs(history[nearest]!.generation - gen)) nearest = index;
    });
    setHover(nearest);
  };

  return (
    <figure className="flex flex-col gap-2" aria-labelledby={titleId}>
      <figcaption id={titleId} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">Reward per unit, by generation</span>
        {SERIES.map((series) => (
          <span key={series.key} className="inline-flex items-center gap-1.5">
            <svg width="14" height="4" aria-hidden>
              <line x1="0" y1="2" x2="14" y2="2" strokeWidth="2" strokeLinecap="round" className={series.className} />
            </svg>
            {series.label}
          </span>
        ))}
      </figcaption>
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-auto w-full touch-none select-none"
          role="img"
          aria-label={`Reward per unit over ${history.length} generations; the latest evaluation ${fmt(last.evalReward)}`}
          onPointerMove={onPointer}
          onPointerLeave={() => setHover(null)}
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line
                x1={PAD.left}
                x2={W - PAD.right}
                y1={y(tick)}
                y2={y(tick)}
                className={tick === 0 ? "stroke-[#c3c2b7] dark:stroke-[#383835]" : "stroke-[#e1e0d9] dark:stroke-[#2c2c2a]"}
                strokeWidth="1"
              />
              <text x={PAD.left - 6} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-[#898781] text-[12px] tabular-nums">
                {tick}
              </text>
            </g>
          ))}
          {xTicks.map((gen) => (
            <text key={gen} x={x(gen)} y={H - 8} textAnchor="middle" className="fill-[#898781] text-[12px] tabular-nums">
              {gen}
            </text>
          ))}
          {SERIES.map((series) => (
            <polyline
              key={series.key}
              fill="none"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              className={series.className}
              points={drawn.map((line) => `${x(line.generation)},${y(line[series.key])}`).join(" ")}
            />
          ))}
          {history.length === 1 && SERIES.map((series) => <circle key={series.key} cx={x(last.generation)} cy={y(last[series.key])} r="4" className={series.dot} />)}
          {ends.map(({ series, y: labelY }) => (
            <text key={series.key} x={W - PAD.right + 8} y={labelY} dy="0.32em" className="fill-muted-foreground text-[12px]">
              {series.label} {fmt(last[series.key])}
            </text>
          ))}
          {shown && (
            <g>
              <line x1={x(shown.generation)} x2={x(shown.generation)} y1={PAD.top} y2={H - PAD.bottom} className="stroke-[#898781]" strokeWidth="1" />
              {SERIES.map((series) => (
                <circle key={series.key} cx={x(shown.generation)} cy={y(shown[series.key])} r="4" strokeWidth="2" className={`${series.dot} stroke-card`} />
              ))}
            </g>
          )}
        </svg>
        {shown && (
          <div
            className="pointer-events-none absolute top-1 rounded-md border bg-popover px-2 py-1.5 text-xs shadow-sm"
            style={{ left: `${(x(shown.generation) / W) * 100}%`, transform: x(shown.generation) > W / 2 ? "translateX(calc(-100% - 8px))" : "translateX(8px)" }}
          >
            <p className="mb-1 text-muted-foreground">Generation {shown.generation}</p>
            {SERIES.map((series) => (
              <p key={series.key} className="flex items-center gap-1.5">
                <svg width="10" height="4" aria-hidden>
                  <line x1="0" y1="2" x2="10" y2="2" strokeWidth="2" className={series.className} />
                </svg>
                <strong className="tabular-nums">{fmt(shown[series.key])}</strong>
                <span className="text-muted-foreground">{series.label}</span>
              </p>
            ))}
            <p className="mt-1 text-muted-foreground">
              Won {shown.wins}/{shown.maps} · zones held {fmt(shown.zonesBlue)} vs {fmt(shown.zonesRed)}
            </p>
            <p className="text-muted-foreground">Took {Math.round(shown.ms)} ms</p>
          </div>
        )}
      </div>
      <details className="text-xs" onToggle={(event) => setTableOpen(event.currentTarget.open)}>
        <summary className="cursor-pointer text-muted-foreground">The numbers</summary>
        {tableOpen && (
          <div className="max-h-56 overflow-auto">
            <table className="mt-2 w-full text-left tabular-nums">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="pr-3 font-normal">Gen</th>
                  <th className="pr-3 font-normal">Evaluation</th>
                  <th className="pr-3 font-normal">Mean</th>
                  <th className="pr-3 font-normal">Won</th>
                  <th className="pr-3 font-normal" title="Seconds of zones held, blue – red (evaluation, mean per map)">
                    Held s
                  </th>
                  <th className="pr-3 font-normal" title="Units left at the end, blue – red (evaluation, mean per map)">
                    Left
                  </th>
                  <th className="font-normal">Took</th>
                </tr>
              </thead>
              <tbody>
                {[...history].reverse().slice(0, 200).map((line) => (
                  <tr key={line.generation}>
                    <td className="pr-3">{line.generation}</td>
                    <td className="pr-3">{fmt(line.evalReward)}</td>
                    <td className="pr-3">{fmt(line.meanReward)}</td>
                    <td className="pr-3">
                      {line.wins}/{line.maps}
                    </td>
                    <td className="pr-3">
                      {Math.round(line.scoreBlue)} – {Math.round(line.scoreRed)}
                    </td>
                    <td className="pr-3">
                      {fmt(line.aliveBlue)} – {fmt(line.aliveRed)}
                    </td>
                    <td>{Math.round(line.ms)} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </details>
    </figure>
  );
}
