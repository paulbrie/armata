"use client";

import { useDeepSubject } from "subjecto/react";
import { cn } from "@/lib/utils";
import { $lite } from "@/store/subjects";

/**
 * #733, the generation under way on the Training card: its phase (the training battles, then the evaluation) and how
 * many are played, and each core's battle: its map and how far into the fighting it is (a battle on Lite Sim is over
 * in a blink: its core shows the battles it played).
 */

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

function Bar({ share, className }: { share: number; className?: string }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <div className={cn("h-full rounded-full bg-primary motion-safe:transition-[width] motion-safe:duration-300", className)} style={{ width: `${Math.round(Math.min(1, Math.max(0, share)) * 100)}%` }} />
    </div>
  );
}

export function CoresProgress() {
  const [progress] = useDeepSubject($lite, "progress");
  if (!progress) return null;
  const { phase, done, total, cores, generation } = progress;
  return (
    <section className="flex flex-col gap-2" aria-label="The generation under way">
      <div className="flex flex-col gap-1">
        <p className="flex justify-between text-xs tabular-nums">
          <span>
            Generation {generation} · {phase === "training" ? "training battles" : "evaluation"}
          </span>
          <span className="text-muted-foreground">
            {done} / {total}
          </span>
        </p>
        <Bar share={total ? done / total : 0} className={phase === "evaluation" ? "bg-emerald-500 dark:bg-emerald-400" : undefined} />
      </div>
      <ol className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-1.5" aria-label="Each core's battle">
        {cores.map((core, index) => (
          <li key={index} className={cn("flex flex-col gap-1 rounded-md border px-2 py-1.5", core.mapSeed === null && "opacity-60")}>
            <p className="flex justify-between gap-1 text-[11px] tabular-nums">
              <span className="font-medium">Core {index + 1}</span>
              <span className="text-muted-foreground">{core.mapSeed === null ? "waiting" : `map ${core.mapSeed}`}</span>
            </p>
            <Bar share={core.mapSeed === null ? 0 : core.fightingS / Math.max(1, core.duration)} />
            <p className="flex justify-between text-[11px] text-muted-foreground tabular-nums">
              <span>{core.mapSeed === null ? "—" : `${clock(core.fightingS)} / ${clock(core.duration)}`}</span>
              <span>{core.played} played</span>
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}
