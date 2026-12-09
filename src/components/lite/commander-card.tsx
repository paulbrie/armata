"use client";

import { useDeepSubject } from "subjecto/react";
import { cn } from "@/lib/utils";
import { $lite } from "@/store/subjects";
import { liteWatchFrames, liteWatchScene } from "@/store/actions/lite";
import type { CommanderNote, NoteTag } from "@/lib/lite/armata/explain";
import { BattleSummary, battleSummaryOf } from "@/components/lite/battle-summary";

/**
 * #733, West's commander in words: each of its decisions in the battle on screen that changed something (a kind sent
 * elsewhere, a stance, a purchase, a resale) and the inputs that drove it, worked out from its network
 * (`lib/lite/armata/explain.ts`, deterministic), up to the replay's frame on screen, newest first.
 */

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

const TAG: Record<NoteTag, { label: string; className: string }> = {
  zone: { label: "move", className: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  stance: { label: "stance", className: "bg-violet-500/15 text-violet-700 dark:text-violet-300" },
  buy: { label: "buy", className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  counter: { label: "counter", className: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
  resell: { label: "resell", className: "bg-rose-500/15 text-rose-700 dark:text-rose-300" },
};

export function CommanderCard() {
  const [notes] = useDeepSubject($lite, "watch/notes");
  const [shown] = useDeepSubject($lite, "watch/shown");
  const [mapSeed] = useDeepSubject($lite, "watch/mapSeed");
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        West&apos;s commander in the battle on screen (map {mapSeed}), as the replay reaches each word, newest first: what it changed and
        the inputs that drove it (each taken out in turn, its network run again). The same networks always give the same words.
      </p>
      <CommanderNotes notes={notes} shown={shown} />
    </div>
  );
}

/** A commander's words up to the replay's frame (`shown`, seconds of fighting), newest first (#733: the home page's two too). */
export function CommanderNotes({ notes, shown, className }: { notes: readonly CommanderNote[]; shown: number; className?: string }) {
  const upTo = notes.filter((note) => note.timeS <= shown + 0.01);
  return (
    <div className={className}>
      {upTo.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing yet: its first word comes when the fighting starts.</p>
      ) : (
        <ol className="flex flex-col divide-y rounded-lg border" aria-label="The commander's decisions, newest first">
          {upTo
            .slice()
            .reverse()
            .map((note, index) => (
              <li key={note.timeS} className={cn("flex gap-3 px-3 py-2 text-sm", index === 0 && "bg-muted/40")}>
                <span className="w-10 shrink-0 pt-0.5 text-xs text-muted-foreground tabular-nums">{clock(note.timeS)}</span>
                <ul className="flex min-w-0 flex-col gap-1.5">
                  {note.lines.map((line, n) => (
                    <li key={n} className="flex flex-col gap-0.5">
                      <span>
                        <span className={cn("mr-1.5 rounded px-1 py-px text-[11px] font-medium", TAG[line.tag].className)}>{TAG[line.tag].label}</span>
                        {line.text}
                      </span>
                      {line.reasons.length > 0 && <span className="text-xs text-muted-foreground">because {line.reasons.join("; ")}</span>}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
        </ol>
      )}
    </div>
  );
}

/** #733, the battle on screen's charts as it plays (the summary's, up to the replay's frame on screen). */
export function BattleChartsCard() {
  // the frames' count and the frame shown: the charts redraw as either moves
  useDeepSubject($lite, "watch/frames");
  const [shown] = useDeepSubject($lite, "watch/shown");
  const scene = liteWatchScene();
  const frames = liteWatchFrames().filter((frame) => frame.fightingS <= shown + 0.01);
  const data = scene && frames.length > 1 ? battleSummaryOf(frames, scene) : null;
  return data ? (
    <BattleSummary data={data} live={{ timeS: shown }} />
  ) : (
    <p className="text-sm text-muted-foreground">The charts start with the battle on screen&apos;s first seconds.</p>
  );
}
