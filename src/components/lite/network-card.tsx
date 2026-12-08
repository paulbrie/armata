"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { useDeepSubject } from "subjecto/react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { $lite } from "@/store/subjects";
import { liteNetwork, selectLiteUnit } from "@/store/actions/lite";
import { FEATURES, INPUTS, OUTPUTS } from "@/lib/lite/brain";
import { rosterKinds, STATS, type UnitKind } from "@/lib/lite/units";

/**
 * #469, one blue unit's network, as it plays the battle on screen. Links: blue for a positive weight, red for a
 * negative one (the reference palette's diverging poles, as the lab's drawing), thicker and more opaque the larger.
 * Nodes: what each one carries now, the same two colours by sign, fuller the larger (grey once the unit is dead).
 * Names on both sides and the values in each node's tooltip, so colour is never alone. Refreshed 5 times a second.
 */

const OUTPUT_NAMES = ["move east", "move north", "ride", "hold"] as const;
const ROW = 14;
const W = 640;
const LEFT = 150;
const MIDDLE = 360;
const RIGHT = 500;
/** links weaker than this share of the strongest aren't drawn (a 16-wide layer has 600 of them) */
const FAINT = 0.08;

const POSITIVE = "stroke-[#2a78d6] dark:stroke-[#3987e5]";
const NEGATIVE = "stroke-[#e34948] dark:stroke-[#e66767]";
const POSITIVE_FILL = "fill-[#2a78d6] dark:fill-[#3987e5]";
const NEGATIVE_FILL = "fill-[#e34948] dark:fill-[#e66767]";

const unitName = (kinds: UnitKind[], slot: number) =>
  `${STATS[kinds[slot]!].label} ${kinds.slice(0, slot).filter((kind) => kind === kinds[slot]).length + 1}`;

function describe(output: Float32Array, kind: UnitKind): string {
  const [east, north, ride, hold] = [output[0]!, output[1]!, output[2]!, output[3]!];
  const throttle = Math.min(1, Math.hypot(east, north));
  const compass = (() => {
    if (hold > 0) return "holds still (to fire)";
    if (throttle < 0.05) return "stays put";
    const ns = north > 0.38 * throttle ? "north" : north < -0.38 * throttle ? "south" : "";
    const ew = east > 0.38 * throttle ? "east" : east < -0.38 * throttle ? "west" : "";
    return `heads ${ns}${ns && ew ? "-" : ""}${ew} at ${Math.round(throttle * 100)}%`;
  })();
  return kind === "infantry" ? `${compass}; ${ride > 0 ? "wants to ride" : "stays on foot"}` : compass;
}

export function NetworkCard() {
  const [selected] = useDeepSubject($lite, "selected");
  const [blue] = useDeepSubject($lite, "config/blue");
  const kinds = rosterKinds(blue);
  const id = useId();
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((tick) => tick + 1), 200);
    return () => clearInterval(timer);
  }, []);
  const view = liteNetwork(selected);

  return (
    <Card>
      <CardHeader>
        <CardTitle>The network</CardTitle>
        <CardDescription>
          One unit&apos;s own network, as it plays the battle above: what it sees on the left, what it decides on the right. Pick a unit
          here or click one of blue&apos;s on the field.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-unit`}>Unit</Label>
            <select id={`${id}-unit`} className="h-8 min-w-40 rounded-lg border bg-background px-2 text-sm" value={selected} onChange={(event) => selectLiteUnit(Number(event.target.value))}>
              {kinds.map((_, slot) => (
                <option key={slot} value={slot}>
                  {unitName(kinds, slot)}
                </option>
              ))}
            </select>
          </div>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {!view ? "" : !view.alive ? "Destroyed in this battle." : `${view.aboard ? "Aboard a transport; " : ""}${describe(view.activity!.output, view.kind)}.`}
          </p>
        </div>
        {view && <NetworkDrawing params={view.params} hidden={view.hidden} activity={view.activity} />}
        <p className="text-xs text-muted-foreground">
          zone1 is the nearest zone, zone3 the farthest · dx, dz: how far east and north (in 100 m) · owner and progress: +1 ours, −1 the
          enemy&apos;s · enemy: the nearest one its side sees (under fog of war; none: distance 2) · last mx, mz: its previous move · the
          hidden layer and the outputs are tanh (−1…1).
        </p>
      </CardContent>
    </Card>
  );
}

function NetworkDrawing({ params, hidden, activity }: { params: Float32Array; hidden: number; activity: { input: Float32Array; hidden: Float32Array; output: Float32Array } | null }) {
  const rows = Math.max(INPUTS, hidden, OUTPUTS);
  const H = rows * ROW + 16;
  const yOf = (index: number, count: number) => 8 + (H - 16) * ((index + 0.5) / count);

  // the links only change with the weights (a new battle), not with each refresh
  const links = useMemo(() => {
    let max = 1e-9;
    for (const weight of params) max = Math.max(max, Math.abs(weight));
    const drawn: { key: string; x1: number; y1: number; x2: number; y2: number; weight: number; strength: number }[] = [];
    const add = (key: string, x1: number, y1: number, x2: number, y2: number, weight: number) => {
      const strength = Math.abs(weight) / max;
      if (strength >= FAINT) drawn.push({ key, x1, y1, x2, y2, weight, strength });
    };
    for (let h = 0; h < hidden; h += 1) for (let i = 0; i < INPUTS; i += 1) add(`ih-${h}-${i}`, LEFT, yOf(i, INPUTS), MIDDLE, yOf(h, hidden), params[h * INPUTS + i]!);
    for (let o = 0; o < OUTPUTS; o += 1)
      for (let h = 0; h < hidden; h += 1) add(`ho-${o}-${h}`, MIDDLE, yOf(h, hidden), RIGHT, yOf(o, OUTPUTS), params[INPUTS * hidden + o * (hidden + 1) + h]!);
    // the strongest drawn last, on top
    return drawn.sort((a, b) => a.strength - b.strength);
    // yOf only depends on hidden
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, hidden]);

  const node = (key: string, cx: number, cy: number, r: number, value: number | null, title: string) => (
    <g key={key}>
      <title>{title}</title>
      <circle cx={cx} cy={cy} r={r} className="fill-card stroke-muted-foreground" strokeWidth="1" />
      {value !== null && (
        <circle cx={cx} cy={cy} r={r - 1} className={value >= 0 ? POSITIVE_FILL : NEGATIVE_FILL} fillOpacity={Math.min(1, Math.abs(value))} />
      )}
    </g>
  );
  const fmt = (value: number) => (Math.round(value * 100) / 100).toFixed(2);

  return (
    <figure className="flex flex-col gap-1">
      <figcaption className="flex flex-wrap gap-x-4 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <svg width="14" height="4" aria-hidden>
            <line x1="0" y1="2" x2="14" y2="2" strokeWidth="2" className={POSITIVE} />
          </svg>
          positive weight / value
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="14" height="4" aria-hidden>
            <line x1="0" y1="2" x2="14" y2="2" strokeWidth="2" className={NEGATIVE} />
          </svg>
          negative
        </span>
        <span>
          thicker, fuller: larger · {params.length} weights, {links.length} drawn
        </span>
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mx-auto h-auto w-full max-w-3xl"
        role="img"
        aria-label={`A network of ${INPUTS} inputs, ${hidden} hidden units and ${OUTPUTS} outputs${activity ? `; it outputs ${OUTPUT_NAMES.map((name, o) => `${name} ${fmt(activity.output[o]!)}`).join(", ")}` : ""}`}
      >
        <g>
          {links.map((link) => (
            <line
              key={link.key}
              x1={link.x1}
              y1={link.y1}
              x2={link.x2}
              y2={link.y2}
              strokeWidth={0.4 + 2.4 * link.strength}
              strokeOpacity={0.1 + 0.8 * link.strength}
              className={link.weight > 0 ? POSITIVE : NEGATIVE}
            />
          ))}
        </g>
        {FEATURES.map((name, i) => {
          const value = activity ? activity.input[i]! : null;
          return (
            <g key={name}>
              {node(`in-${i}`, LEFT, yOf(i, INPUTS), 4.5, value, `${name}: ${value === null ? "—" : fmt(value)}`)}
              <text x={LEFT - 9} y={yOf(i, INPUTS)} dy="0.32em" textAnchor="end" className="fill-foreground text-[10px]">
                {name}
              </text>
              <text x={8} y={yOf(i, INPUTS)} dy="0.32em" className="fill-muted-foreground text-[10px] tabular-nums">
                {value === null ? "" : fmt(value)}
              </text>
            </g>
          );
        })}
        {Array.from({ length: hidden }, (_, h) => {
          const value = activity ? activity.hidden[h]! : null;
          return node(`h-${h}`, MIDDLE, yOf(h, hidden), 6, value, `hidden ${h + 1}: ${value === null ? "—" : fmt(value)}`);
        })}
        {OUTPUT_NAMES.map((name, o) => {
          const value = activity ? activity.output[o]! : null;
          return (
            <g key={name}>
              {node(`out-${o}`, RIGHT, yOf(o, OUTPUTS), 8, value, `${name}: ${value === null ? "—" : fmt(value)}`)}
              <text x={RIGHT + 14} y={yOf(o, OUTPUTS)} dy="0.32em" className="fill-foreground text-[12px]">
                {name}
                <tspan className="fill-muted-foreground tabular-nums">{value === null ? "" : ` ${fmt(value)}`}</tspan>
              </text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
