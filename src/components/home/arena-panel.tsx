"use client";

import { useEffect } from "react";
import { formatDistanceToNow, parseISO } from "date-fns";
import { useDeepSubject } from "subjecto/react";
import { $home } from "@/store/subjects";
import { stopArena, watchArena } from "@/store/actions/arena";
import type { PublicArenaResponse } from "@/schemas/api/agents";
import { seriesSetup } from "@/components/agents/series-text";

const DISPLAY = "font-[family-name:var(--font-display)] uppercase";

const STATUS: Record<string, string> = { queued: "Next battle about to start", hosting: "Seating the two AIs", playing: "Playing now" };

/**
 * #945, the arena: two of our agents fighting again and again on armata.game (a duel series the agent worker hosts in
 * public rooms, sped up; #965: sides swapped each battle or not, its map sizes), its score so far, the battle under way and the latest results.
 * Nothing shows while there's no series.
 */
export function ArenaPanel() {
  const [arena] = useDeepSubject($home, "arena");
  useEffect(() => {
    void watchArena();
    return stopArena;
  }, []);
  const series = arena.series;
  if (!series) return null;
  return <ArenaScore series={series} />;
}

export function ArenaScore({ series }: { series: NonNullable<PublicArenaResponse["series"]> }) {
  const played = series.wins.first + series.wins.second + series.draws;
  const leader = series.wins.first === series.wins.second ? null : series.wins.first > series.wins.second ? series.first.name : series.second.name;
  const current = series.current;
  const last = series.recent[0];
  return (
    <section aria-labelledby="arena-title" data-testid="arena" className="flex flex-col gap-4 border border-[#73dbff]/30 bg-[#050f17]/85 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 id="arena-title" className={`${DISPLAY} text-xl tracking-[0.08em] text-[#f4fbff]`}>
          {series.first.name} vs {series.second.name} · on armata.game, non-stop
        </h3>
        <span className="text-xs text-[#a9b0bb]">{series.active ? `played at ${series.speed}× in public rooms, ${seriesSetup(series)}` : "stopped"}</span>
      </div>
      <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1" aria-live="polite">
        <span className={`${DISPLAY} text-4xl tabular-nums text-[#e6f5ff]`}>
          {series.first.name} {series.wins.first} – {series.wins.second} {series.second.name}
        </span>
        <span className="text-sm text-[#a9b0bb]">
          {played === 0 ? "no battle finished yet" : leader ? `${leader} leads` : "level"}
          {series.draws > 0 ? ` · ${series.draws} ${series.draws === 1 ? "draw" : "draws"}` : ""}
          {last?.finishedAt ? ` · last battle ${formatDistanceToNow(parseISO(last.finishedAt), { addSuffix: true })}: ${resultText(series, last)}` : ""}
        </span>
      </p>
      {series.recent.length > 0 && (
        <ol aria-label="The latest battles, newest first" className="flex flex-wrap gap-1.5">
          {series.recent.map((result, index) => (
            <li
              key={index}
              title={resultText(series, result)}
              className={`rounded px-1.5 py-0.5 text-xs ${result.winner === "first" ? "bg-[#2a78d6]/80 text-white" : result.winner === "second" ? "bg-[#eb6834]/85 text-white" : "bg-[#a9b0bb]/25 text-[#e6f5ff]"}`}
            >
              {result.winner === "first" ? series.first.name : result.winner === "second" ? series.second.name : result.winner === "draw" ? "draw" : "—"}
            </li>
          ))}
        </ol>
      )}
      {current && (
        <p className="text-sm text-[#a9b0bb]">
          {STATUS[current.status] ?? current.status}
          {current.room ? ` in public room ${current.room}` : ""}: {current.firstBlue ? series.first.name : series.second.name} on Blue, {current.firstBlue ? series.second.name : series.first.name} on Red
          {current.mapSize ? `, on a ${current.mapSize} map` : ""}
          {current.status === "playing" && current.room ? " · open armata.game to watch it live" : ""}
        </p>
      )}
    </section>
  );
}

const resultText = (series: NonNullable<PublicArenaResponse["series"]>, result: NonNullable<PublicArenaResponse["series"]>["recent"][number]) =>
  (result.winner === "first" ? `${series.first.name} won` : result.winner === "second" ? `${series.second.name} won` : result.winner === "draw" ? "a draw" : "no result") +
  (result.mapSize ? ` (${result.mapSize} map)` : "");
