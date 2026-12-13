"use client";

import { useEffect } from "react";
import { useDeepSubject } from "subjecto/react";
import { $lite } from "@/store/subjects";
import { refreshLiteServerSaves, updateLiteConfig } from "@/store/actions/lite";
import { LITE_POOL_MAX } from "@/schemas/entities/lite";

/**
 * A pool's opponents (the Opponent setting's "Pool"): Armata's AI at each level, our scripts (the Sentinel, #931 the
 * Phalanx, #945 the Battery and the Column), and the networks kept on
 * the server, frozen. Each pair of a generation plays one of them in turn, and the evaluation plays them all.
 */

const FIXED = [
  { entry: "ai:easy", label: "Armata's AI, easy" },
  { entry: "ai:medium", label: "Armata's AI, medium" },
  { entry: "ai:hard", label: "Armata's AI, hard" },
  { entry: "sentinel", label: "The Sentinel (our rules)" },
  { entry: "phalanx", label: "The Phalanx (our rules: massed infantry)" },
  { entry: "battery", label: "The Battery (our rules: the Phalanx with artillery)" },
  { entry: "column", label: "The Column (our rules: the Battery's numbers searched, its tanks with the infantry)" },
] as const;

export function PoolPicker() {
  // (the settings as a whole: a nested path goes stale when they are replaced)
  const [config] = useDeepSubject($lite, "config");
  const pool = config.pool;
  const [saves] = useDeepSubject($lite, "serverSaves");
  useEffect(() => {
    if ($lite.getValue().serverSaves === null) void refreshLiteServerSaves();
  }, []);
  const chosen = new Set(pool);
  const toggle = (entry: string, on: boolean) => {
    const next = on ? [...pool.filter((each) => each !== entry), entry] : pool.filter((each) => each !== entry);
    updateLiteConfig({ pool: next });
  };
  const options = [...FIXED.map((each) => ({ ...each, title: undefined as string | undefined })), ...(saves ?? []).map((save) => ({ entry: `save:${save.id}`, label: `“${save.name}” (gen ${save.generation})`, title: "Networks kept on the server, frozen: they play East as they were saved" }))];
  // a save chosen that the list doesn't hold (deleted, or not read yet)
  const unlisted = pool.filter((entry) => !options.some((option) => option.entry === entry));
  return (
    <fieldset className="flex min-w-0 basis-full flex-col gap-1.5">
      <legend className="text-sm">
        The pool: East in training, a pair of networks against each in turn ({pool.length} of {LITE_POOL_MAX} at most; none: Armata&apos;s AI at the level above)
      </legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {[...options, ...unlisted.map((entry) => ({ entry, label: `${entry.slice(0, 13)}… (not listed)`, title: undefined }))].map((option) => (
          <label key={option.entry} className="flex items-center gap-1.5 text-sm" title={option.title}>
            <input
              type="checkbox"
              checked={chosen.has(option.entry)}
              disabled={!chosen.has(option.entry) && pool.length >= LITE_POOL_MAX}
              onChange={(event) => toggle(option.entry, event.target.checked)}
            />
            {option.label}
          </label>
        ))}
        {saves === null && <span className="text-xs text-muted-foreground">Reading your saves…</span>}
      </div>
      <label
        className="flex items-center gap-1.5 text-sm"
        title="Each opponent gets pairs by the share of its training battles lost lately (the last ~20 generations): those that still win get most, those always beaten a pair now and then. Off: each in turn"
      >
        <input type="checkbox" checked={config.poolFocus} onChange={(event) => updateLiteConfig({ poolFocus: event.target.checked })} />
        More battles against the opponents it loses to
      </label>
    </fieldset>
  );
}

/** A pool's opponent in a few words: "AI hard", "Sentinel", a save's name. */
export function poolLabel(entry: string, saves: readonly { id: string; name: string }[] | null): string {
  if (entry === "sentinel") return "Sentinel";
  if (entry === "phalanx") return "Phalanx";
  if (entry === "battery") return "Battery";
  if (entry === "column") return "Column";
  if (entry.startsWith("ai:")) return `AI ${entry.slice(3)}`;
  const id = entry.slice("save:".length);
  return saves?.find((save) => save.id === id)?.name ?? `${id.slice(0, 8)}…`;
}

/** A pool's battles: those won against each of its opponents (the evaluation's maps, or training's). */
export function PoolWins({ against, label = "Maps won against each opponent of the pool" }: { against: Record<string, { wins: number; maps: number }>; label?: string }) {
  const [saves] = useDeepSubject($lite, "serverSaves");
  return (
    <ul className="flex flex-wrap gap-x-3 text-xs text-muted-foreground" aria-label={label}>
      {Object.entries(against).map(([entry, { wins, maps }]) => (
        <li key={entry}>
          {poolLabel(entry, saves)} <span className={wins === maps ? "text-foreground" : undefined}>{wins}/{maps}</span>
        </li>
      ))}
    </ul>
  );
}
