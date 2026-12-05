"use client";

import { cn } from "@/lib/utils";
import type { LaneProgress } from "@/store/types";

/** Battle time as m:ss. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** What a core is doing, in a line: its game's map, battle clock and score, or why it has none. */
export function laneText(lane: LaneProgress): string {
  const done = lane.games ? ` · ${lane.games} done` : "";
  if (lane.state === "loading") return `loading Armata's engine…${done}`;
  if (lane.state === "idle") return lane.seed ? `between games${done}` : `ready${done}`;
  return `map ${lane.seed} · ${clock(lane.timeS)} of ${clock(lane.maxS)} · ${lane.us}–${lane.them}${done}`;
}

/**
 * A browser training's cores, a game each: the battle clock of the game under way against its longest
 * (a decided game ends sooner), its score (ours–theirs), and the games the core has finished.
 */
export function CoreList({ lanes }: { lanes: LaneProgress[] }) {
  if (!lanes.length) return null;
  return (
    <ul aria-label="Cores" className={cn("grid basis-full grid-cols-1 gap-x-6 gap-y-2 text-xs", lanes.length > 4 && "md:grid-cols-2")}>
      {lanes.map((lane) => {
        const name = `Core ${lane.slot + 1}`;
        const share = lane.state === "playing" && lane.maxS > 0 ? Math.min(1, lane.timeS / lane.maxS) : 0;
        return (
          <li key={lane.slot} className="flex min-w-0 flex-col gap-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="shrink-0 font-medium">{name}</span>
              <span className="min-w-0 text-right text-muted-foreground tabular-nums">{laneText(lane)}</span>
            </div>
            <div
              role="progressbar"
              aria-label={`${name}: battle time of its game`}
              aria-valuemin={0}
              aria-valuemax={Math.max(1, lane.maxS)}
              aria-valuenow={lane.state === "playing" ? lane.timeS : 0}
              aria-valuetext={laneText(lane)}
              className="h-1 w-full overflow-hidden rounded-full bg-muted"
            >
              <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${share * 100}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
