"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { useDeepSubject } from "subjecto/react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { $lite } from "@/store/subjects";
import { liteNetwork, selectLiteUnit, type LiteEconomyView, type LiteSideEconomy } from "@/store/actions/lite";
import { ZONE_NAMES } from "@/lib/lite/commander";
import type { Order } from "@/lib/lite/sim";
import { ARMY, KINDS, rosterKinds, type Roster, type Side, type UnitKind } from "@/lib/lite/units";

/**
 * #469, one blue unit's network, or its commander's, as it plays the battle on screen. Links: blue for a positive weight, red for a
 * negative one (the reference palette's diverging poles, as the lab's drawing), thicker and more opaque the larger.
 * Nodes: what each one carries now, the same two colours by sign, fuller the larger (grey once the unit is dead).
 * Names on both sides and the values in each node's tooltip, so colour is never alone. Refreshed 5 times a second.
 */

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
  `${ARMY.blue[kinds[slot]!].name} ${kinds.slice(0, slot).filter((kind) => kind === kinds[slot]).length + 1}`;

function describe(output: Float32Array, kind: UnitKind): string {
  const [go, engage, ride, hold] = [output[0]!, output[1]!, output[2]!, output[3]!];
  const parts: string[] = [];
  if (hold > 0) parts.push("holds still (to fire)");
  else {
    if (Math.abs(go) < 0.05) parts.push("waits on its way");
    else parts.push(`${go > 0 ? "goes its way" : "backs off its way"} at ${Math.round(Math.min(1, Math.abs(go)) * 100)}%`);
    if (engage > 0.2) parts.push(`closes on the nearest enemy (${Math.round(engage * 100)}%)`);
    else if (engage < -0.2) parts.push(`keeps away from the nearest enemy (${Math.round(-engage * 100)}%)`);
  }
  if (kind === "infantry") parts.push(ride > 0 ? "wants to ride" : "stays on foot");
  return parts.join("; ");
}

export const stanceName = (stance: number) => (stance > 0.2 ? `attack ${stance.toFixed(1)}` : stance < -0.2 ? `survival ${stance.toFixed(1)}` : `balanced ${stance.toFixed(1)}`);

/** The commander's orders as they stand, for the kinds blue fields. */
function describeOrders(orders: Order[], blue: Roster): string {
  return KINDS.map((kind, k) => ({ kind, order: orders[k] }))
    .filter(({ kind, order }) => blue[kind] > 0 && order)
    .map(({ kind, order }) => `${ARMY.blue[kind].name.split(" (")[0]} → ${ZONE_NAMES[order!.zone] ?? order!.zone}, ${stanceName(order!.stance)}`)
    .join(" · ");
}

export function NetworkCard() {
  const [selected] = useDeepSubject($lite, "selected");
  const [blue] = useDeepSubject($lite, "config/blue");
  const kinds = rosterKinds(blue);
  // after the units: the reinforcements' networks, one per kind (#470), then the commander
  const commander = kinds.length + KINDS.length;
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
          One unit&apos;s own network, or the commander&apos;s, as it plays the battle above: what it sees on the left, what it decides
          on the right. Pick one here or click one of blue&apos;s units on the field.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-unit`}>Network</Label>
            <select id={`${id}-unit`} className="h-8 min-w-40 rounded-lg border bg-background px-2 text-sm" value={selected} onChange={(event) => selectLiteUnit(Number(event.target.value))}>
              <option value={commander}>Commander</option>
              {kinds.map((_, slot) => (
                <option key={slot} value={slot}>
                  {unitName(kinds, slot)}
                </option>
              ))}
              {KINDS.map((kind, k) => (
                <option key={kind} value={kinds.length + k}>
                  {`Bought: ${ARMY.blue[kind].name.split(" (")[0]}s`}
                </option>
              ))}
            </select>
          </div>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {!view
              ? ""
              : view.kind === "commander"
                ? `Orders: ${describeOrders(view.orders, blue)} (every 5 s).`
                : view.kind === "reserve"
                  ? "None of this kind bought in this battle yet: its network's weights."
                : !view.alive
                  ? "Destroyed in this battle."
                  : `${ARMY.blue[view.kind].name.split(" (")[0]} → ${ZONE_NAMES[view.orders[KINDS.indexOf(view.kind)]?.zone ?? 1]} zone; ${view.aboard ? "aboard an IFV; " : ""}${describe(view.activity!.output, view.kind)}.`}
          </p>
        </div>
        {view?.economy && <EconomyPanel economy={view.economy} />}
        {view && <NetworkDrawing params={view.params} hidden={view.hidden} activity={view.activity} features={view.features} outputs={view.outputs} />}
        <p className="text-xs text-muted-foreground">
          {view?.kind === "commander"
            ? "Zones west to east · owner and progress: +1 ours, −1 the enemy's · ours in it, enemies near: counts / 5 · distance: from our units' centre, in km · left: the share of each kind still alive · seen: under fog of war · outputs: each kind's score for each zone (the highest is its order) and its stance (−1 survival … +1 attack)."
            : "way dx, dz: the direction of its way to its zone (the simulator finds it round buildings and up the easy slopes) · distances in km · height, enemy above: in 50 m · hull down: the enemy sees only its turret · can hurt it: one of its weapons goes through that enemy's front · stance: its order's, −1 survival … +1 attack · enemy: the nearest one its side sees (under fog of war; none: distance 2) · go: along its way (< 0 back), engage: towards the nearest enemy (< 0 away)."}{" "}
          The hidden layer and the outputs are tanh (−1…1).
        </p>
      </CardContent>
    </Card>
  );
}

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};
const shortName = (side: Side, kind: UnitKind) => ARMY[side][kind].name.split(" (")[0];
/** purchases shown, newest first */
const LAST_BOUGHT = 6;

/**
 * #470: the credits and purchases in the battle on screen: each side's credits, income and units on the field, what
 * it bought (by kind, then the latest in order); on the commander's network, what it would buy now.
 */
function EconomyPanel({ economy }: { economy: LiteEconomyView }) {
  const side = (which: Side, own: LiteSideEconomy) => {
    const kinds = KINDS.filter((each) => own.byKind[each] > 0);
    return (
      <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-1.5">
        <dt className="shrink-0 text-muted-foreground">{which === "blue" ? "West (blue)" : "East (red)"}</dt>
        <dd>
          {own.credits.toLocaleString("en")} credits (+{own.income}/min) · {own.fielded}/{economy.cap} on the field · bought{" "}
          {kinds.length ? kinds.map((each) => `${shortName(which, each)} ×${own.byKind[each]}`).join(", ") : "nothing yet"}
        </dd>
      </div>
    );
  };
  const latest = economy.bought.slice(-LAST_BOUGHT).reverse();
  return (
    <section aria-label="Credits and purchases" className="flex flex-col gap-1.5 rounded-lg border px-3 py-2 text-sm tabular-nums">
      <dl className="flex flex-col gap-0.5">
        {side("blue", economy.sides.blue)}
        {economy.sides.red && side("red", economy.sides.red)}
      </dl>
      {economy.wants && (
        <p>
          <span className="text-muted-foreground">Would buy now: </span>
          {economy.wants.kind
            ? `${shortName("blue", economy.wants.kind)} (its highest buy score it can afford; spend ${economy.wants.spend.toFixed(2)})`
            : economy.wants.spend <= 0
              ? `nothing, it saves (spend ${economy.wants.spend.toFixed(2)})`
              : "nothing it can: too few credits, no room (30 units), or no reinforcement left"}
          <span className="text-muted-foreground"> · it decides every 5 s</span>
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {latest.length
          ? `Latest purchases: ${latest.map((each) => `${clock(each.time)} ${each.side === "blue" ? "West" : "East"} ${shortName(each.side, each.kind)}`).join(" · ")}`
          : "No purchase yet in this battle."}
      </p>
    </section>
  );
}

function NetworkDrawing({
  params,
  hidden,
  activity,
  features,
  outputs,
}: {
  params: Float32Array;
  hidden: number;
  activity: { input: Float32Array; hidden: Float32Array; output: Float32Array } | null;
  features: readonly string[];
  outputs: readonly string[];
}) {
  const INPUTS = features.length;
  const OUTPUTS = outputs.length;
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
    // yOf only depends on the sizes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, hidden, INPUTS, OUTPUTS]);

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
        aria-label={`A network of ${INPUTS} inputs, ${hidden} hidden units and ${OUTPUTS} outputs${activity ? `; it outputs ${outputs.map((name, o) => `${name} ${fmt(activity.output[o]!)}`).join(", ")}` : ""}`}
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
        {features.map((name, i) => {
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
        {outputs.map((name, o) => {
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
