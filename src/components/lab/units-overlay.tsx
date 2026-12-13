"use client";

import { useState } from "react";
import type { BattleScene, FrameUnit } from "@/lib/armata/sim/frames";
import type { BattleTally, LostUnit, UnitTally } from "@/lib/armata/sim/unit-tally";
import { clock } from "@/components/lab/format";
import { withBasePath } from "@/lib/base-path";
import { cn } from "@/lib/utils";

/**
 * Each side's units on the field at the frame shown, over the battle map (below it on a phone): a line per unit (#945:
 * each one, not grouped), its kind's icon (Armata's own, `npm run armata:fetch`: tinted by the side; a kind without one
 * shows an empty frame), its name and number (as the kills and targets name it), its life and, when it carries any, its
 * ammunition; #945: what it did so far (its kills, the damage it dealt: `tallyBattle`), and a tab of the side's units lost
 * (who destroyed each, when). Renders; its one state is the tab shown.
 */

const ICON_TINT: Record<string, string> = { blue: "bg-[#2a78d6] dark:bg-[#3987e5]", red: "bg-[#e34948] dark:bg-[#e66767]" };

/** where a unit kind's icon is served (a key the battle names its kinds by) */
export const unitIconPath = (kind: string) => withBasePath(`/armata-icons/units/${encodeURIComponent(kind)}.svg`);

export interface UnitLine {
  id: number;
  kind: string;
  name: string;
  /** 0–100 */
  health: number;
  /** rounds left, in percent (absent: its weapons never run out) */
  ammo?: number;
}

/** A side's units, one line each: by name, then by number (a kind's units together, each its own line). */
export function unitLinesOf(units: readonly FrameUnit[], side: string, nameOf: (kind: string) => string): UnitLine[] {
  return units
    .filter((unit) => unit.side === side)
    .map((unit) => ({ id: unit.id, kind: unit.kind, name: nameOf(unit.kind), health: unit.health, ...(unit.ammo !== undefined ? { ammo: unit.ammo } : {}) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id);
}

const lifeColour = (health: number) => (health > 60 ? "bg-[#4a9d5b]" : health > 30 ? "bg-[#d39a2c]" : "bg-[#c2410c]");

function UnitIcon({ kind, side }: { kind: string; side: string }) {
  const url = `url("${unitIconPath(kind)}")`;
  return (
    <span
      aria-hidden
      className={cn("inline-block h-4 w-10 shrink-0", ICON_TINT[side] ?? "bg-muted-foreground")}
      style={{ maskImage: url, WebkitMaskImage: url, maskRepeat: "no-repeat", WebkitMaskRepeat: "no-repeat", maskPosition: "center", WebkitMaskPosition: "center", maskSize: "contain", WebkitMaskSize: "contain" }}
    />
  );
}

/** A unit's record in a few characters: "2 kills · 140 dmg" (nothing yet: empty). */
export function recordOf(tally: Pick<UnitTally, "kills" | "damage"> | undefined): string {
  if (!tally) return "";
  const parts = [...(tally.kills ? [`${tally.kills} ${tally.kills === 1 ? "kill" : "kills"}`] : []), ...(tally.damage >= 1 ? [`${Math.round(tally.damage)} dmg`] : [])];
  return parts.join(" · ");
}

const RECORD_HINT = "kills, and damage dealt: the enemy life it took, in points (each unit has 100), shared among the units aiming at a target when it lost them";

function SidePanel({ side, label, lines, textClass, tally, nameOf }: { side: string; label: string; lines: UnitLine[]; textClass: string; tally?: BattleTally; nameOf: (kind: string) => string }) {
  const [tab, setTab] = useState<"field" | "lost">("field");
  const lost = tally?.lost.filter((unit) => unit.side === side) ?? [];
  const record = (id: number) => recordOf(tally?.units.get(`${side}:${id}`));
  const tabClass = (on: boolean) => cn("rounded px-1 py-px", on ? cn("bg-muted font-medium", textClass) : "text-muted-foreground hover:text-foreground");
  return (
    <section aria-label={`${label}'s units`} className="pointer-events-auto min-w-0 flex-1 rounded-md bg-background/85 px-2 py-1.5 text-xs shadow-sm backdrop-blur-sm sm:max-w-[20rem] sm:flex-none">
      <div className="mb-1 flex items-baseline gap-1.5">
        <h4 className={cn("font-medium", textClass)}>{label}</h4>
        <div role="tablist" aria-label={`${label}'s units`} className="flex gap-0.5">
          <button type="button" role="tab" aria-selected={tab === "field"} className={tabClass(tab === "field")} onClick={() => setTab("field")}>
            {lines.length} on the field
          </button>
          <button type="button" role="tab" aria-selected={tab === "lost"} className={tabClass(tab === "lost")} onClick={() => setTab("lost")}>
            {lost.length} lost
          </button>
        </div>
      </div>
      {tab === "lost" ? (
        <LostList lost={lost} side={side} nameOf={nameOf} />
      ) : lines.length === 0 ? (
        <p className="text-muted-foreground">None on the field.</p>
      ) : (
        <ul className="flex max-h-36 flex-col gap-1 overflow-y-auto sm:max-h-52">
          {lines.map((line) => {
            const life = `${Math.round(line.health)}% life${line.ammo !== undefined ? `, ${Math.round(line.ammo)}% ammunition` : ""}`;
            return (
              <li key={line.id} className="flex items-center gap-1.5" title={`${line.name} #${line.id}: ${life}${record(line.id) ? `; ${record(line.id)} (${RECORD_HINT})` : ""}`}>
                <UnitIcon kind={line.kind} side={side} />
                <span className="min-w-0 flex-1 truncate">
                  {line.name}
                  <span className="text-muted-foreground"> #{line.id}</span>
                </span>
                {record(line.id) && <span className="shrink-0 text-[0.65rem] text-muted-foreground tabular-nums">{record(line.id)}</span>}
                <span className="flex w-10 shrink-0 flex-col gap-px" aria-label={life}>
                  <span className="relative h-1.5 overflow-hidden rounded-[1px] bg-muted">
                    <span className={cn("absolute inset-y-0 left-0", lifeColour(line.health))} style={{ width: `${Math.max(4, line.health)}%` }} />
                  </span>
                  {line.ammo !== undefined && (
                    <span className="relative h-1 overflow-hidden rounded-[1px] bg-muted">
                      <span className="absolute inset-y-0 left-0 bg-[#73a9ff]" style={{ width: `${Math.max(2, line.ammo)}%` }} />
                    </span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** A side's units lost, the latest first: when, how (destroyed by whom, or withdrawn) and what each had done. */
function LostList({ lost, side, nameOf }: { lost: LostUnit[]; side: string; nameOf: (kind: string) => string }) {
  if (lost.length === 0) return <p className="text-muted-foreground">None lost yet.</p>;
  return (
    <ul className="flex max-h-36 flex-col gap-1 overflow-y-auto sm:max-h-52">
      {lost.map((unit) => {
        const how =
          unit.how === "destroyed"
            ? `destroyed ${clock(unit.goneS)}${unit.killer ? ` by ${nameOf(unit.killer.kind)}${unit.killer.id !== null ? ` #${unit.killer.id}` : ""}` : ""}`
            : `withdrawn ${clock(unit.goneS)}`;
        const record = recordOf(unit);
        return (
          <li key={unit.id} className="flex items-center gap-1.5" title={`${nameOf(unit.kind)} #${unit.id}: ${how}${record ? `; ${record} (${RECORD_HINT})` : ""}`}>
            <span className="opacity-50">
              <UnitIcon kind={unit.kind} side={side} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate">
                {nameOf(unit.kind)}
                <span className="text-muted-foreground"> #{unit.id}</span>
              </span>
              <span className="block truncate text-[0.65rem] text-muted-foreground">{how}</span>
            </span>
            {record && <span className="shrink-0 text-[0.65rem] text-muted-foreground tabular-nums">{record}</span>}
          </li>
        );
      })}
    </ul>
  );
}

export function UnitsOverlay({
  units,
  scene,
  labels,
  textClass,
  tally,
}: {
  units: readonly FrameUnit[];
  scene: BattleScene;
  labels: Record<string, string>;
  textClass: (side: string) => string;
  /** #945: what each unit did so far, and the units lost */
  tally?: BattleTally;
}) {
  const nameOf = (kind: string) => scene.kinds[kind]?.name ?? kind.replaceAll("_", " ");
  return (
    <div className="flex items-end justify-between gap-2 p-2 sm:pointer-events-none sm:absolute sm:inset-x-2 sm:bottom-2 sm:z-10 sm:p-0">
      {scene.sides.map((side) => (
        <SidePanel key={side} side={side} label={labels[side] ?? side} lines={unitLinesOf(units, side, nameOf)} textClass={textClass(side)} tally={tally} nameOf={nameOf} />
      ))}
    </div>
  );
}
