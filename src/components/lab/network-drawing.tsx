"use client";

import { inputsOf } from "@/lib/armata/tnn/features";
import { outputsOf } from "@/lib/armata/tnn/policy";
import { shapeOf } from "@/lib/armata/tnn/commander";
import { netLinks, type NetShape } from "@/lib/armata/tnn/net";

/**
 * A network drawn from its weights: inputs on the left, the hidden layer, outputs on the right. A link is
 * blue for a positive weight, red for a negative one (the reference palette's diverging poles), and thicker
 * and more opaque the larger it is. Names on both sides, and the sign in the legend, so colour is never alone.
 */

const ROW = 13;
const W = 560;
const LEFT = 120;
const RIGHT = 440;

export function NetworkDrawing({ hidden, weights, version }: { hidden: number; weights: number[]; version: number }) {
  const shape: NetShape = shapeOf(hidden, version);
  const outputs = outputsOf(version).slice(0, shape.outputs);
  const links = netLinks(shape, weights);
  if (!links) return <p className="text-sm text-destructive">These weights don&apos;t fit this network&apos;s shape.</p>;

  const rows = Math.max(shape.inputs, shape.outputs, hidden);
  const H = rows * ROW + 16;
  const yOf = (index: number, count: number) => 8 + (H - 16) * ((index + 0.5) / count);
  const middle = (LEFT + RIGHT) / 2;
  const link = (key: string, x1: number, y1: number, x2: number, y2: number, weight: number) => {
    const strength = Math.abs(weight) / links.max;
    if (strength < 0.04) return null;
    return (
      <line
        key={key}
        x1={x1}
        y1={y1}
        x2={x2}
        y2={y2}
        strokeWidth={0.5 + 2.5 * strength}
        strokeOpacity={0.15 + 0.85 * strength}
        className={weight > 0 ? "stroke-[#2a78d6] dark:stroke-[#3987e5]" : "stroke-[#e34948] dark:stroke-[#e66767]"}
      />
    );
  };

  return (
    <figure className="flex flex-col gap-1">
      <figcaption className="flex flex-wrap gap-x-4 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <svg width="14" height="4" aria-hidden>
            <line x1="0" y1="2" x2="14" y2="2" strokeWidth="2" className="stroke-[#2a78d6] dark:stroke-[#3987e5]" />
          </svg>
          positive weight
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="14" height="4" aria-hidden>
            <line x1="0" y1="2" x2="14" y2="2" strokeWidth="2" className="stroke-[#e34948] dark:stroke-[#e66767]" />
          </svg>
          negative weight
        </span>
        <span>thicker: larger · {weights.length} weights</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`A network of ${shape.inputs} inputs, ${hidden} hidden units and ${shape.outputs} outputs`}>
        <g>
          {links.ih
            ? links.ih.flatMap((row, j) => row.map((weight, i) => link(`ih-${j}-${i}`, LEFT, yOf(i, shape.inputs), middle, yOf(j, hidden), weight)))
            : links.io!.flatMap((row, o) => row.map((weight, i) => link(`io-${o}-${i}`, LEFT, yOf(i, shape.inputs), RIGHT, yOf(o, shape.outputs), weight)))}
          {links.ho?.flatMap((row, j) => row.map((weight, o) => link(`ho-${j}-${o}`, middle, yOf(j, hidden), RIGHT, yOf(o, shape.outputs), weight)))}
        </g>
        {inputsOf(version).map((input, i) => (
          <g key={input.id}>
            <title>{input.hint}</title>
            <circle cx={LEFT} cy={yOf(i, shape.inputs)} r="3" className="fill-muted-foreground" />
            <text x={LEFT - 6} y={yOf(i, shape.inputs)} dy="0.32em" textAnchor="end" className="fill-foreground text-[9px]">
              {input.name}
            </text>
          </g>
        ))}
        {Array.from({ length: hidden }, (_, j) => (
          <circle key={j} cx={middle} cy={yOf(j, hidden)} r="5" className="fill-card stroke-muted-foreground" strokeWidth="1.5" />
        ))}
        {outputs.map((output, o) => (
          <g key={output.id}>
            <title>{output.hint}</title>
            <circle cx={RIGHT} cy={yOf(o, shape.outputs)} r="3" className="fill-muted-foreground" />
            <text x={RIGHT + 6} y={yOf(o, shape.outputs)} dy="0.32em" className="fill-foreground text-[9px]">
              {output.name}
            </text>
          </g>
        ))}
      </svg>
    </figure>
  );
}
