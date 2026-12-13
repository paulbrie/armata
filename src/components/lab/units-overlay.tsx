"use client";

import type { BattleScene, FrameUnit } from "@/lib/armata/sim/frames";
import { withBasePath } from "@/lib/base-path";
import { cn } from "@/lib/utils";

/**
 * Each side's units on the field at the frame shown, over the battle map (below it on a phone): a line per unit (#945:
 * each one, not grouped), its kind's icon (Armata's own, `npm run armata:fetch`: tinted by the side; a kind without one
 * shows an empty frame), its name and number (as the kills and targets name it), its life and, when it carries any, its
 * ammunition. Pure render.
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

function SidePanel({ side, label, lines, textClass }: { side: string; label: string; lines: UnitLine[]; textClass: string }) {
  return (
    <section aria-label={`${label}'s units`} className="pointer-events-auto min-w-0 flex-1 rounded-md bg-background/85 px-2 py-1.5 text-xs shadow-sm backdrop-blur-sm sm:max-w-[17rem] sm:flex-none">
      <h4 className={cn("mb-1 font-medium", textClass)}>
        {label} · {lines.length} {lines.length === 1 ? "unit" : "units"}
      </h4>
      {lines.length === 0 ? (
        <p className="text-muted-foreground">None on the field.</p>
      ) : (
        <ul className="flex max-h-36 flex-col gap-1 overflow-y-auto sm:max-h-52">
          {lines.map((line) => {
            const life = `${Math.round(line.health)}% life${line.ammo !== undefined ? `, ${Math.round(line.ammo)}% ammunition` : ""}`;
            return (
              <li key={line.id} className="flex items-center gap-1.5" title={`${line.name} #${line.id}: ${life}`}>
                <UnitIcon kind={line.kind} side={side} />
                <span className="min-w-0 flex-1 truncate">
                  {line.name}
                  <span className="text-muted-foreground"> #{line.id}</span>
                </span>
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

export function UnitsOverlay({
  units,
  scene,
  labels,
  textClass,
}: {
  units: readonly FrameUnit[];
  scene: BattleScene;
  labels: Record<string, string>;
  textClass: (side: string) => string;
}) {
  const nameOf = (kind: string) => scene.kinds[kind]?.name ?? kind.replaceAll("_", " ");
  return (
    <div className="flex items-end justify-between gap-2 p-2 sm:pointer-events-none sm:absolute sm:inset-x-2 sm:bottom-2 sm:z-10 sm:p-0">
      {scene.sides.map((side) => (
        <SidePanel key={side} side={side} label={labels[side] ?? side} lines={unitLinesOf(units, side, nameOf)} textClass={textClass(side)} />
      ))}
    </div>
  );
}
