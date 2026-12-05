"use client";

import { useId, useMemo, useState } from "react";
import type { GenerationLine } from "@/schemas/entities/tnn";
import { battleTime } from "@/components/lab/format";

/**
 * A training's progress, one point per generation: the exam's fitness (the network as it stands, on the fixed
 * exam maps), and the variations' mean and best fitness (on that generation's maps). One y-axis (all three are
 * the same fitness), a crosshair readout, a legend with direct labels at the line ends, and the numbers in a
 * table below. Colours: the dataviz reference palette's first three categorical slots, light and dark steps.
 */

const SERIES = [
  { key: "exam", label: "Exam", className: "stroke-[#2a78d6] dark:stroke-[#3987e5]", dot: "fill-[#2a78d6] dark:fill-[#3987e5]" },
  { key: "mean", label: "Mean", className: "stroke-[#eb6834] dark:stroke-[#d95926]", dot: "fill-[#eb6834] dark:fill-[#d95926]" },
  { key: "top", label: "Best variation", className: "stroke-[#1baf7a] dark:stroke-[#199e70]", dot: "fill-[#1baf7a] dark:fill-[#199e70]" },
] as const;
type SeriesKey = (typeof SERIES)[number]["key"];

const valueOf = (line: GenerationLine, key: SeriesKey) => (key === "exam" ? line.exam.fitness : line[key]);
const fmt = (value: number) => (Math.round(value * 100) / 100).toFixed(2);

const W = 640;
const H = 220;
const PAD = { top: 12, right: 128, bottom: 28, left: 44 };

function niceTicks(min: number, max: number, count = 4): number[] {
  const span = max - min || 1;
  const step = 10 ** Math.floor(Math.log10(span / count));
  const nice = [1, 2, 5, 10].map((factor) => factor * step).find((value) => span / value <= count) ?? step * 10;
  const ticks: number[] = [];
  for (let value = Math.ceil(min / nice) * nice; value <= max + 1e-9; value += nice) ticks.push(Math.round(value * 1e6) / 1e6);
  return ticks;
}

export function TrainingChart({ history }: { history: GenerationLine[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const titleId = useId();

  const geometry = useMemo(() => {
    const values = history.flatMap((line) => SERIES.map((series) => valueOf(line, series.key)));
    let min = Math.min(0, ...values);
    let max = Math.max(0, ...values);
    if (max - min < 1) [min, max] = [min - 0.5, max + 0.5];
    const ticks = niceTicks(min, max);
    min = Math.min(min, ticks[0] ?? min);
    max = Math.max(max, ticks.at(-1) ?? max);
    const gens = history.map((line) => line.gen);
    const g0 = Math.min(...gens);
    const g1 = Math.max(...gens, g0 + 1);
    const x = (gen: number) => PAD.left + ((gen - g0) / (g1 - g0)) * (W - PAD.left - PAD.right);
    const y = (value: number) => PAD.top + (1 - (value - min) / (max - min)) * (H - PAD.top - PAD.bottom);
    return { ticks, x, y, g0, g1 };
  }, [history]);

  if (history.length === 0) {
    return <p className="text-sm text-muted-foreground">The chart starts with the first generation.</p>;
  }

  const { ticks, x, y, g0, g1 } = geometry;
  const last = history.at(-1)!;
  const shown = hover === null ? null : history[hover];
  const xTicks = niceTicks(g0, g1, 5).filter((gen) => Number.isInteger(gen));

  // direct labels at the line ends, nudged apart so they never overlap
  const ends = SERIES.map((series) => ({ series, y: y(valueOf(last, series.key)) })).sort((a, b) => a.y - b.y);
  for (let index = 1; index < ends.length; index++) ends[index]!.y = Math.max(ends[index]!.y, ends[index - 1]!.y + 15);

  const onPointer = (event: React.PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const px = ((event.clientX - box.left) / box.width) * W;
    let nearest = 0;
    history.forEach((line, index) => {
      if (Math.abs(x(line.gen) - px) < Math.abs(x(history[nearest]!.gen) - px)) nearest = index;
    });
    setHover(nearest);
  };

  return (
    <figure className="flex flex-col gap-2" aria-labelledby={titleId}>
      <figcaption id={titleId} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">Fitness by generation</span>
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
          aria-label={`Fitness over ${history.length} generations; the latest exam ${fmt(last.exam.fitness)}`}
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
              points={history.map((line) => `${x(line.gen)},${y(valueOf(line, series.key))}`).join(" ")}
            />
          ))}
          {history.length === 1 &&
            SERIES.map((series) => (
              <circle key={series.key} cx={x(last.gen)} cy={y(valueOf(last, series.key))} r="4" className={series.dot} />
            ))}
          {ends.map(({ series, y: labelY }) => (
            <text key={series.key} x={W - PAD.right + 8} y={labelY} dy="0.32em" className="fill-muted-foreground text-[12px]">
              {series.label} {fmt(valueOf(last, series.key))}
            </text>
          ))}
          {shown && (
            <g>
              <line
                x1={x(shown.gen)}
                x2={x(shown.gen)}
                y1={PAD.top}
                y2={H - PAD.bottom}
                className="stroke-[#898781]"
                strokeWidth="1"
              />
              {SERIES.map((series) => (
                <circle
                  key={series.key}
                  cx={x(shown.gen)}
                  cy={y(valueOf(shown, series.key))}
                  r="4"
                  strokeWidth="2"
                  className={`${series.dot} stroke-card`}
                />
              ))}
            </g>
          )}
        </svg>
        {shown && (
          <div
            className="pointer-events-none absolute top-1 rounded-md border bg-popover px-2 py-1.5 text-xs shadow-sm"
            style={{ left: `${(x(shown.gen) / W) * 100}%`, transform: x(shown.gen) > W / 2 ? "translateX(calc(-100% - 8px))" : "translateX(8px)" }}
          >
            <p className="mb-1 text-muted-foreground">Generation {shown.gen}</p>
            {SERIES.map((series) => (
              <p key={series.key} className="flex items-center gap-1.5">
                <svg width="10" height="4" aria-hidden>
                  <line x1="0" y1="2" x2="10" y2="2" strokeWidth="2" className={series.className} />
                </svg>
                <strong className="tabular-nums">{fmt(valueOf(shown, series.key))}</strong>
                <span className="text-muted-foreground">{series.label}</span>
              </p>
            ))}
            <p className="mt-1 text-muted-foreground">
              Exam {shown.exam.wins}/{shown.exam.games} won · lead {fmt(shown.exam.lead)}
            </p>
            {(shown.battleS !== undefined || shown.exam.battleS !== undefined) && (
              <p className="text-muted-foreground">
                Games lasted {battleTime(shown.battleS)} of battle · the exam&apos;s {battleTime(shown.exam.battleS)}
              </p>
            )}
            <p className="text-muted-foreground">Took {shown.seconds}s to play here</p>
          </div>
        )}
      </div>
      <details className="text-xs">
        <summary className="cursor-pointer text-muted-foreground">The numbers</summary>
        <div className="max-h-56 overflow-auto">
          <table className="mt-2 w-full text-left tabular-nums">
            <thead className="text-muted-foreground">
              <tr>
                <th className="pr-3 font-normal">Gen</th>
                <th className="pr-3 font-normal">Exam</th>
                <th className="pr-3 font-normal">Won</th>
                <th className="pr-3 font-normal">Lost</th>
                <th className="pr-3 font-normal">Lead</th>
                <th className="pr-3 font-normal">Mean</th>
                <th className="pr-3 font-normal">Best</th>
                <th className="pr-3 font-normal" title="How long the variations' games lasted, in battle time (on average)">
                  Game time
                </th>
                <th className="pr-3 font-normal" title="How long the exam's games lasted, in battle time (on average)">
                  Exam time
                </th>
                <th className="font-normal" title="How long the generation took to play, in real (wall-clock) time">
                  Took
                </th>
              </tr>
            </thead>
            <tbody>
              {[...history].reverse().map((line) => (
                <tr key={line.gen}>
                  <td className="pr-3">{line.gen}</td>
                  <td className="pr-3">{fmt(line.exam.fitness)}</td>
                  <td className="pr-3">
                    {line.exam.wins}/{line.exam.games}
                  </td>
                  <td className="pr-3">{line.exam.losses}</td>
                  <td className="pr-3">{fmt(line.exam.lead)}</td>
                  <td className="pr-3">{fmt(line.mean)}</td>
                  <td className="pr-3">{fmt(line.top)}</td>
                  <td className="pr-3">{battleTime(line.battleS)}</td>
                  <td className="pr-3">{battleTime(line.exam.battleS)}</td>
                  <td>{line.seconds}s</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
