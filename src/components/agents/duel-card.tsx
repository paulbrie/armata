"use client";

import { useEffect } from "react";
import Link from "next/link";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { useDeepSubject } from "subjecto/react";
import { formatDistanceToNow, parseISO } from "date-fns";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { CreateDuelRequestSchema } from "@/schemas/api/agents";
import type { DuelSide, DuelStatus, PublicDuel } from "@/schemas/entities/duel";
import { $agents } from "@/store/subjects";
import { startDuel, stopDuels, watchDuels } from "@/store/actions/agents";

const selectClass = "h-8 w-full rounded-lg border bg-background px-2 text-sm";

const STATUS_LABEL: Record<DuelStatus, string> = {
  queued: "Waiting for the worker",
  hosting: "Seating the agents",
  playing: "Playing",
  done: "Over",
  failed: "Failed",
};

/**
 * Agent duels: two of the person's agents fight each other in a private room the agent worker hosts (it holds their
 * credentials). Both must be enabled and running in the worker. The list refreshes while a duel is waiting or under way.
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

  const onSubmit = handleSubmit(async (values) => {
    await startDuel(values);
  });
  const fieldError = errors.blueAgentId?.message ?? errors.redAgentId?.message;

  return (
    <Card data-testid="duel-card">
      <CardHeader>
        <CardTitle>Duel</CardTitle>
        <CardDescription>Two of your AIs fight each other in a private room. Both must be enabled, with the agent worker running.</CardDescription>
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
          <Button type="submit" disabled={duels.saving || enabled.length < 2}>
            {duels.saving ? "Starting…" : "Start the duel"}
          </Button>
        </form>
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
