"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { cn } from "cn";

const STEPS = [
  { key: "map", label: "The map", doing: (map: number) => `Fetching map ${map} from the server…` },
  { key: "engine", label: "Armata's engine", doing: () => "Starting Armata's engine and playing the first seconds…" },
] as const;
/** #733: Lite Sim's second step (no engine to load: it plays at once) */
const LITE_ENGINE = { label: "Lite Sim", doing: () => "Starting Lite Sim and playing the first seconds…" } as const;

/** after this long on a step, say why it can take a while (seconds) */
const SLOW_S = 15;

/**
 * #733: what a new battle on /lite waits for, so the card doesn't look stuck: a spinner, the step (its map from the
 * server, then Armata's engine in the battle's worker until its first second is played) and the time spent so far.
 * The size of the battle it stands in for, so the page doesn't jump when it starts.
 */
export function BattleLoading({
  step,
  since,
  mapSeed,
  sim = "armata",
}: {
  step: "map" | "engine" | null;
  since: number | null;
  mapSeed: number;
  /** #733: the simulator that plays it (Lite Sim loads no engine) */
  sim?: "armata" | "lite";
}) {
  const steps = sim === "lite" ? [STEPS[0], { ...STEPS[1], ...LITE_ENGINE }] : STEPS;
  // the clock starts in the browser (the page is prerendered: no time read while rendering)
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, []);
  const current = step ?? "map";
  const index = STEPS.findIndex((each) => each.key === current);
  // on this step so far
  const seconds = since === null || now === null ? null : Math.max(0, Math.floor((now - since) / 1000));
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex aspect-[4/3] max-h-[36rem] w-full flex-col items-center justify-center gap-4 rounded-lg border border-dashed bg-muted/30 px-4 text-center"
    >
      <Loader2 aria-hidden className="size-10 text-primary motion-safe:animate-spin" />
      <p className="text-sm font-medium">{steps[index]!.doing(mapSeed)}</p>
      <ol className="flex items-center gap-2 text-xs text-muted-foreground" aria-label="Steps">
        {steps.map((each, at) => (
          <li key={each.key} className="flex items-center gap-2">
            {at > 0 && <span aria-hidden className="h-px w-6 bg-border" />}
            <span
              aria-hidden
              className={cn("size-2 rounded-full", at < index ? "bg-primary" : at === index ? "bg-primary motion-safe:animate-pulse" : "bg-border")}
            />
            <span className={cn(at === index && "text-foreground")} aria-current={at === index ? "step" : undefined}>
              {each.label}
              {at < index ? " ✓" : ""}
            </span>
          </li>
        ))}
      </ol>
      {seconds !== null && <p className="text-xs text-muted-foreground tabular-nums">{seconds} s</p>}
      {seconds !== null && seconds >= SLOW_S && (
        <p className="max-w-sm text-xs text-muted-foreground">
          {current === "map"
            ? "A map the server hasn't made before takes a while: it's made once, then kept."
            : sim === "lite"
              ? "A busy training shares this computer's cores."
              : "The engine loads from armata.game the first time, and a busy training shares this computer's cores."}
        </p>
      )}
    </div>
  );
}
