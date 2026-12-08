"use client";

import { useEffect, useMemo, useRef } from "react";
import type { HeroActivity, HeroCommander } from "@/components/home/hero-battle";

/**
 * #667, West's commander's network under the home page's battle, as it decides: its inputs (what it sees of the
 * battle) along the top, its hidden layer in the middle, its outputs (each kind's zone and stance, what to buy) along
 * the bottom. Links in the page's colours, cyan for a positive weight, red for a negative one, stronger the larger;
 * nodes filled by what they carry at the last decision. Decorative: the caption says what it is.
 */

const POSITIVE = [115, 219, 255] as const;
const NEGATIVE = [255, 97, 82] as const;
/** links weaker than this share of the strongest aren't drawn */
const FAINT = 0.12;
const HEIGHT = 150;

interface Link {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  weight: number;
  strength: number;
}

const rgba = (color: readonly number[], alpha: number) => `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;

/** Room on the left for the rows' names */
const GUTTER = 64;
/** Where node `index` of `count` sits along a row `width` wide (after the names, with a margin at the end). */
const xOf = (index: number, count: number, width: number) => GUTTER + (width - GUTTER - 8) * ((index + 0.5) / count);

function links(commander: HeroCommander, width: number, rows: readonly number[]): Link[] {
  const { params, hidden, features, outputs } = commander;
  const inputs = features.length;
  let max = 1e-9;
  for (const weight of params) max = Math.max(max, Math.abs(weight));
  const drawn: Link[] = [];
  const add = (x1: number, y1: number, x2: number, y2: number, weight: number) => {
    const strength = Math.abs(weight) / max;
    if (strength >= FAINT) drawn.push({ x1, y1, x2, y2, weight, strength });
  };
  for (let h = 0; h < hidden; h += 1)
    for (let i = 0; i < inputs; i += 1) add(xOf(i, inputs, width), rows[0]!, xOf(h, hidden, width), rows[1]!, params[h * inputs + i]!);
  for (let o = 0; o < outputs.length; o += 1)
    for (let h = 0; h < hidden; h += 1) add(xOf(h, hidden, width), rows[1]!, xOf(o, outputs.length, width), rows[2]!, params[inputs * hidden + o * (hidden + 1) + h]!);
  return drawn.sort((a, b) => a.strength - b.strength);
}

function draw(context: CanvasRenderingContext2D, width: number, ratio: number, commander: HeroCommander, activity: HeroActivity | null, drawn: Link[], rows: readonly number[]) {
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, HEIGHT);
  for (const link of drawn) {
    context.strokeStyle = rgba(link.weight > 0 ? POSITIVE : NEGATIVE, 0.05 + 0.4 * link.strength);
    context.lineWidth = 0.4 + 1.4 * link.strength;
    context.beginPath();
    context.moveTo(link.x1, link.y1);
    context.lineTo(link.x2, link.y2);
    context.stroke();
  }
  const layers: { count: number; values: Float32Array | null; r: number }[] = [
    { count: commander.features.length, values: activity?.input ?? null, r: 2.6 },
    { count: commander.hidden, values: activity?.hidden ?? null, r: 4 },
    { count: commander.outputs.length, values: activity?.output ?? null, r: 3.4 },
  ];
  layers.forEach((layer, row) => {
    for (let n = 0; n < layer.count; n += 1) {
      const x = xOf(n, layer.count, width);
      const y = rows[row]!;
      context.beginPath();
      context.arc(x, y, layer.r, 0, Math.PI * 2);
      context.fillStyle = "#050f17";
      context.fill();
      const value = layer.values?.[n] ?? 0;
      if (value !== 0) {
        context.fillStyle = rgba(value > 0 ? POSITIVE : NEGATIVE, Math.min(1, 0.15 + Math.abs(value)));
        context.fill();
      }
      context.strokeStyle = "rgba(169,176,187,0.5)";
      context.lineWidth = 0.8;
      context.stroke();
    }
  });
}

export function HeroNetwork({ commander, activity }: { commander: HeroCommander; activity: HeroActivity | null }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef(activity);
  const rows = useMemo(() => [14, HEIGHT / 2, HEIGHT - 14] as const, []);
  const state = useRef<{ width: number; ratio: number; drawn: Link[] }>({ width: 0, ratio: 1, drawn: [] });

  // the links follow the weights and the width; the nodes, each decision
  useEffect(() => {
    const element = canvas.current;
    const frame = box.current;
    const context = element?.getContext("2d");
    if (!element || !frame || !context) return;
    const resize = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const width = frame.clientWidth;
      element.width = Math.round(width * ratio);
      element.height = Math.round(HEIGHT * ratio);
      state.current = { width, ratio, drawn: links(commander, width, rows) };
      draw(context, width, ratio, commander, latest.current, state.current.drawn, rows);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(frame);
    resize();
    return () => observer.disconnect();
  }, [commander, rows]);

  useEffect(() => {
    latest.current = activity;
    const context = canvas.current?.getContext("2d");
    const { width, ratio, drawn } = state.current;
    if (context && width > 0) draw(context, width, ratio, commander, activity, drawn, rows);
  }, [activity, commander, rows]);

  return (
    <div ref={box} aria-hidden className="relative w-full" style={{ height: HEIGHT }}>
      <canvas ref={canvas} className="absolute inset-0 size-full" />
      <span className="absolute top-[14px] left-0 -translate-y-1/2 text-[0.55rem] tracking-[0.12em] text-[#a9b0bb] uppercase">
        {commander.features.length} inputs
      </span>
      <span className="absolute top-1/2 left-0 -translate-y-1/2 text-[0.55rem] tracking-[0.12em] text-[#a9b0bb] uppercase">
        {commander.hidden} hidden
      </span>
      <span className="absolute bottom-[14px] left-0 translate-y-1/2 text-[0.55rem] tracking-[0.12em] text-[#a9b0bb] uppercase">
        {commander.outputs.length} outputs
      </span>
    </div>
  );
}
