"use client";

import type { BattleScene, FrameUnit } from "@/lib/armata/sim/frames";
import { withBasePath } from "@/lib/base-path";
import { cn } from "@/lib/utils";

/**
 * Each side's units on the field at the frame shown, over the battle map (below it on a phone): a line per kind, its
 * icon (Armata's own, `npm run armata:fetch`: tinted by the side; a kind without one shows an empty frame), its name,
 * how many, and each one's life. Pure render.
 */

const ICON_TINT: Record<string, string> = { blue: "bg-[#2a78d6] dark:bg-[#3987e5]", red: "bg-[#e34948] dark:bg-[#e66767]" };

/** where a unit kind's icon is served (a key the battle names its kinds by) */
export const unitIconPath = (kind: string) => withBasePath(`/armata-icons/units/${encodeURIComponent(kind)}.svg`);

export interface KindLine {
  kind: string;
  name: string;
  /** each unit's life (0–100), the most hurt first */
  health: number[];
}

/** A side's units by kind: the most numerous first, then by name. */
export function kindLinesOf(units: readonly FrameUnit[], side: string, nameOf: (kind: string) => string): KindLine[] {
  const byKind = new Map<string, number[]>();
  for (const unit of units) if (unit.side === side) byKind.set(unit.kind, [...(byKind.get(unit.kind) ?? []), unit.health]);
  return [...byKind]
    .map(([kind, health]) => ({ kind, name: nameOf(kind), health: health.sort((a, b) => a - b) }))
    .sort((a, b) => b.health.length - a.health.length || a.name.localeCompare(b.name));
}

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

function SidePanel({ side, label, lines, textClass }: { side: string; label: string; lines: KindLine[]; textClass: string }) {
  const count = lines.reduce((sum, line) => sum + line.health.length, 0);
  return (
    <section aria-label={`${label}'s units`} className="pointer-events-auto min-w-0 flex-1 rounded-md bg-background/85 px-2 py-1.5 text-xs shadow-sm backdrop-blur-sm sm:max-w-[16rem] sm:flex-none">
      <h4 className={cn("mb-1 font-medium", textClass)}>
        {label} · {count} {count === 1 ? "unit" : "units"}
      </h4>
      {lines.length === 0 ? (
        <p className="text-muted-foreground">None on the field.</p>
      ) : (
        <ul className="flex max-h-36 flex-col gap-1 overflow-y-auto sm:max-h-44">
          {lines.map((line) => (
            <li key={line.kind} className="flex items-center gap-1.5" title={`${line.name}: ${line.health.map((h) => `${Math.round(h)}%`).join(", ")} life`}>
              <UnitIcon kind={line.kind} side={side} />
              <span className="min-w-0 flex-1 truncate">{line.name}</span>
              <span className="tabular-nums text-muted-foreground">×{line.health.length}</span>
              <span className="flex gap-px" aria-label={`life ${line.health.map((h) => `${Math.round(h)}%`).join(", ")}`}>
                {line.health.slice(0, 6).map((h, i) => (
                  <span key={i} className="relative h-2.5 w-1 overflow-hidden rounded-[1px] bg-muted">
                    <span className={cn("absolute inset-x-0 bottom-0", h > 60 ? "bg-[#4a9d5b]" : h > 30 ? "bg-[#d39a2c]" : "bg-[#c2410c]")} style={{ height: `${Math.max(4, h)}%` }} />
                  </span>
                ))}
              </span>
            </li>
          ))}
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
        <SidePanel key={side} side={side} label={labels[side] ?? side} lines={kindLinesOf(units, side, nameOf)} textClass={textClass(side)} />
      ))}
    </div>
  );
}
