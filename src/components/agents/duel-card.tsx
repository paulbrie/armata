"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { useDeepSubject } from "subjecto/react";
import { formatDistanceToNow, parseISO } from "date-fns";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { CreateDuelRequestSchema } from "@/schemas/api/agents";
import { SERIES_MAPS, type DuelSide, type DuelStatus, type PublicDuel, type PublicSeries, type SeriesMaps } from "@/schemas/entities/duel";
import { MAPS_LABEL, seriesSetup } from "@/components/agents/series-text";
import { $agents } from "@/store/subjects";
import { startDuel, stopDuels, stopSeries, watchDuels } from "@/store/actions/agents";

const selectClass = "h-8 w-full rounded-lg border bg-background px-2 text-sm";

const STATUS_LABEL: Record<DuelStatus, string> = {
  queued: "Waiting for the worker",
  hosting: "Seating the agents",
  playing: "Playing",
  done: "Over",
  failed: "Failed",
};

/**
 * Agent duels: two of the person's agents fight each other in a public room the agent worker hosts and watches (#945:
 * an arena, anyone can watch it on armata.game; it holds their credentials). Both must be enabled and running in the worker. The list refreshes while a duel is waiting or under way.
 */
export function DuelCard() {
  const [agents] = useDeepSubject($agents, "list");
  // the parent path: its fields change in place (a nested path can go stale)
  const [duels] = useDeepSubject($agents, "duels");
  const enabled = agents.filter((agent) => agent.enabled);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({ resolver: zodResolver(CreateDuelRequestSchema), defaultValues: { blueAgentId: "", redAgentId: "" } });

  useEffect(() => {
    void watchDuels();
    return stopDuels;
  }, []);

  // #945: keep them fighting, in arenas anyone can watch on armata.game, at this speed
  const [keep, setKeep] = useState(false);
  const [speed, setSpeed] = useState(8);
  // #965: sides swapped each battle, or Blue always Blue; the maps: one size, or small, medium and large in turn
  const [swap, setSwap] = useState(true);
  const [maps, setMaps] = useState<SeriesMaps>("small");
  const onSubmit = handleSubmit(async (values) => {
    await startDuel(keep ? { ...values, series: { speed, swap, maps } } : values);
  });
  const fieldError = errors.blueAgentId?.message ?? errors.redAgentId?.message;

  return (
    <Card data-testid="duel-card">
      <CardHeader>
        <CardTitle>Duel</CardTitle>
        <CardDescription>
          Two of your AIs fight each other in a public room anyone can watch on armata.game (the worker only watches). With
          &ldquo;Keep them fighting&rdquo;, again and again until you stop it, sides swapped each battle or not, on one map size or
          small, medium and large in turn. Both must be enabled,
          with the agent worker running.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <form onSubmit={onSubmit} noValidate className="flex flex-wrap items-end gap-3">
          {(["blueAgentId", "redAgentId"] as const).map((name) => (
            <div key={name} className="flex min-w-40 flex-1 flex-col gap-1.5">
              <Label htmlFor={`duel-${name}`}>{name === "blueAgentId" ? "Blue" : "Red"}</Label>
              <select id={`duel-${name}`} className={selectClass} aria-invalid={errors[name] ? true : undefined} {...register(name)}>
                <option value="">{enabled.length ? "Pick an AI" : "No enabled AI"}</option>
                {enabled.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                  </option>
                ))}
              </select>
            </div>
          ))}
          <div className="flex flex-col gap-1.5">
            <label className="flex items-center gap-2 text-sm" title="A series of arenas: public rooms the worker watches (anyone can watch them on armata.game), sides swapped each duel, until you stop it; the home page shows the latest series' score">
              <input type="checkbox" checked={keep} onChange={(event) => setKeep(event.target.checked)} />
              Keep them fighting
            </label>
            {keep && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
                <label className="flex items-center gap-2">
                  at
                  <select className="h-7 rounded-md border bg-background px-1.5 text-xs" value={speed} onChange={(event) => setSpeed(Number(event.target.value))} aria-label="Speed">
                    {[1, 2, 4, 8].map((each) => (
                      <option key={each} value={each}>
                        {each}×
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-2">
                  maps
                  <select className="h-7 rounded-md border bg-background px-1.5 text-xs" value={maps} onChange={(event) => setMaps(event.target.value as SeriesMaps)} aria-label="Maps">
                    {SERIES_MAPS.map((each) => (
                      <option key={each} value={each}>
                        {MAPS_LABEL[each]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-2" title="Off: the AI picked for Blue plays Blue in every battle">
                  <input type="checkbox" checked={swap} onChange={(event) => setSwap(event.target.checked)} />
                  swap sides each battle
                </label>
              </div>
            )}
          </div>
          <Button type="submit" disabled={duels.saving || enabled.length < 2}>
            {duels.saving ? "Starting…" : keep ? "Start the series" : "Start the duel"}
          </Button>
        </form>
        {duels.series.length > 0 && (
          <ul className="flex flex-col gap-2 text-sm" data-testid="series-list">
            {duels.series.map((series) => (
              <SeriesRow key={series.id} series={series} />
            ))}
          </ul>
        )}
        {(fieldError || duels.formError) && (
          <p role="alert" className="text-sm text-destructive">
            {fieldError ?? duels.formError}
          </p>
        )}
        {duels.error && (
          <p role="alert" className="text-sm text-destructive">
            {duels.error}
          </p>
        )}
        {duels.status === "loading" && duels.list.length === 0 && <div className="h-12 animate-pulse rounded-lg bg-muted" aria-label="Loading" />}
        {duels.status === "ready" && duels.list.length === 0 && <p className="text-sm text-muted-foreground">No duels yet.</p>}
        {duels.list.length > 0 && (
          <ul className="flex flex-col divide-y text-sm" data-testid="duel-list">
            {duels.list.map((duel) => (
              <DuelRow key={duel.id} duel={duel} />
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** #945: a series: its score so far, the duel under way, a Stop while it goes. */
function SeriesRow({ series }: { series: PublicSeries }) {
  const playing = series.current;
  return (
    <li className="flex flex-col gap-1 rounded-lg border px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-medium">{series.first.name}</span>
        <span className="tabular-nums">{series.wins.first}</span>
        <span className="text-muted-foreground">–</span>
        <span className="tabular-nums">{series.wins.second}</span>
        <span className="font-medium">{series.second.name}</span>
        {series.draws > 0 && <span className="text-xs text-muted-foreground">· {series.draws} {series.draws === 1 ? "draw" : "draws"}</span>}
        <span className="ml-auto flex items-center gap-2">
          <span className="rounded-md border px-1.5 py-0.5 text-xs">{series.active ? `Series · ${series.speed}× · ${seriesSetup(series)}` : "Stopped"}</span>
          {series.active && (
            <Button type="button" size="sm" variant="outline" onClick={() => void stopSeries(series.id)}>
              Stop
            </Button>
          )}
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        {playing ? `${STATUS_LABEL[playing.status]}${playing.room ? ` in public room ${playing.room}` : ""} · ${playing.firstBlue ? series.first.name : series.second.name} on Blue${playing.mapSize ? ` · a ${playing.mapSize} map` : ""}` : series.active ? "The next duel is queued shortly" : "No more duels"}
        {series.failed > 0 && ` · ${series.failed} without a result`}
      </p>
    </li>
  );
}

function DuelRow({ duel }: { duel: PublicDuel }) {
  return (
    <li className="flex flex-col gap-1 py-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <SideName side={duel.blue} colour="text-sky-600 dark:text-sky-400" />
        <span className="text-muted-foreground">vs</span>
        <SideName side={duel.red} colour="text-rose-600 dark:text-rose-400" />
        <span className="ml-auto rounded-md border px-1.5 py-0.5 text-xs">{STATUS_LABEL[duel.status]}</span>
      </div>
      <p className="text-xs text-muted-foreground">
        {formatDistanceToNow(parseISO(duel.createdAt), { addSuffix: true })}
        {duel.room && ` · room ${duel.room}`}
        {duel.battle && ` · battle ${duel.battle}`}
        {duel.mapSize && ` · a ${duel.mapSize} map`}
        {duel.winner && ` · ${winnerText(duel)}`}
        {duel.detail && ` · ${duel.detail}`}
      </p>
    </li>
  );
}

/** The agent's name; a link to its own record of the battle once it has one. */
function SideName({ side, colour }: { side: DuelSide; colour: string }) {
  if (!side.battleId) return <span className={`font-medium ${colour}`}>{side.name}</span>;
  return (
    <Link href={`/battles/${side.battleId}`} className={`font-medium underline-offset-4 hover:underline ${colour}`}>
      {side.name}
    </Link>
  );
}

function winnerText(duel: PublicDuel): string {
  if (duel.winner === "draw") return "a draw";
  return duel.winner === "blue" ? `${duel.blue.name} (Blue) won` : `${duel.red.name} (Red) won`;
}
