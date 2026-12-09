"use client";

import { useDeepSubject } from "subjecto/react";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { MACHINE, stanceName } from "@/components/lite/network-card";
import { ZONE_NAMES } from "@/lib/lite/armata/commander-net";
import { ARMATA_KINDS as KINDS } from "@/lib/lite/armata/kinds";
import { $lite } from "@/store/subjects";
import type { LiteOrderEntry } from "@/store/types";

/**
 * Every order blue's commander gave in the battle on screen (every 5 s: a zone and a stance for each kind it fields),
 * newest first. What changed since the order before is marked; a new battle starts a new log.
 */

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

/** a stance counts as changed when it moves into another band (attack / balanced / survival) or by 0.3 or more */
const band = (stance: number) => (stance > 0.2 ? 1 : stance < -0.2 ? -1 : 0);
const stanceMoved = (now: number, before: number | undefined) => before === undefined || band(now) !== band(before) || Math.abs(now - before) >= 0.3;

export function OrdersCard() {
  const [watch] = useDeepSubject($lite, "watch");
  const fielded = KINDS.map((kind, k) => ({ kind, k }));
  const orders = watch.orders;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Orders</CardTitle>
        <CardDescription>
          Every order West&apos;s commander gave in the battle on screen (map {watch.mapSeed}), newest first: each kind&apos;s zone
          and stance, every 5 s. Marked: what changed since the order before.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {watch.over && watch.cut !== null && (
          // #770: the battle stopped at the training's length, not at Armata's end: no orders after it
          <p className="text-sm text-muted-foreground" data-testid="lite-orders-cut">
            The battle was cut at {clock(watch.cut)}, the Battle length set in Training: no order after it. Armata&apos;s own battle goes on
            until a side wins, 30:00 at most (raise the length up to 1800 s to see it to its end).
          </p>
        )}
        {orders.length === 0 ? (
          <p className="text-sm text-muted-foreground">No order yet in this battle.</p>
        ) : (
          <ol className="flex max-h-96 flex-col overflow-y-auto rounded-lg border font-mono text-xs" aria-label="The commander's orders, newest first">
            {orders
              .map((entry, index) => ({ entry, before: orders[index - 1] }))
              .reverse()
              .map(({ entry, before }) => (
                <OrderRow key={entry.time} entry={entry} before={before} fielded={fielded} />
              ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

function OrderRow({ entry, before, fielded }: { entry: LiteOrderEntry; before: LiteOrderEntry | undefined; fielded: { kind: (typeof KINDS)[number]; k: number }[] }) {
  return (
    <li className="flex flex-col gap-0.5 border-b px-3 py-1.5 last:border-b-0 sm:flex-row sm:gap-3">
      <span className="shrink-0 text-muted-foreground tabular-nums">{clock(entry.time)}</span>
      <span className="flex flex-wrap gap-x-3 gap-y-0.5">
        {fielded.map(({ kind, k }) => {
          const order = entry.orders[k];
          if (!order) return null;
          const previous = before?.orders[k];
          const zoneChanged = !!before && previous?.zone !== order.zone;
          const stanceChanged = !!before && stanceMoved(order.stance, previous?.stance);
          return (
            <span key={kind} className="whitespace-nowrap">
              {MACHINE[kind]} →{" "}
              <span className={cn(zoneChanged && "rounded bg-amber-500/20 px-0.5 font-semibold text-amber-700 dark:text-amber-300")}>{ZONE_NAMES[order.zone] ?? order.zone}</span>,{" "}
              <span className={cn(stanceChanged && "rounded bg-amber-500/20 px-0.5 font-semibold text-amber-700 dark:text-amber-300")}>{stanceName(order.stance)}</span>
            </span>
          );
        })}
        {entry.counters && <span className="whitespace-nowrap rounded bg-sky-500/15 px-1 text-sky-700 dark:text-sky-300">counters {entry.counters}</span>}
        {entry.bought && <span className="whitespace-nowrap rounded bg-emerald-500/15 px-1 text-emerald-700 dark:text-emerald-300">bought {MACHINE[entry.bought]}</span>}
        {entry.resold && <span className="whitespace-nowrap rounded bg-amber-500/15 px-1 text-amber-700 dark:text-amber-300">resold {MACHINE[entry.resold]}</span>}
        {entry.credits !== undefined && <span className="whitespace-nowrap text-muted-foreground tabular-nums">{entry.credits} credits</span>}
      </span>
    </li>
  );
}
