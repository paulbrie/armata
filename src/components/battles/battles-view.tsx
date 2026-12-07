"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useDeepSubject } from "subjecto/react";
import { format, formatDistanceStrict, parseISO } from "date-fns";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { UuidSchema } from "@/schemas/common/primitives";
import type { BattleSummary } from "@/schemas/api/battles";
import { $agents, $battles } from "@/store/subjects";
import { loadAgents } from "@/store/actions/agents";
import { loadBattles, loadMoreBattles } from "@/store/actions/battles";
import { loadCurrentUser } from "@/store/actions/auth";

/**
 * #457, /battles: every battle the user's AIs played (an admin: everyone's), newest first, to open one and inspect
 * its decisions. `?agent=<id>` narrows the list to one AI. One layout for every screen: each battle is a row that wraps.
 */
export function BattlesView() {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const parsedAgent = UuidSchema.safeParse(search.get("agent"));
  const agentId = parsedAgent.success ? parsedAgent.data : null;
  const [list] = useDeepSubject($battles, "list");
  const [status] = useDeepSubject($battles, "status");
  const [error] = useDeepSubject($battles, "error");
  const [more] = useDeepSubject($battles, "more");
  const [loadingMore] = useDeepSubject($battles, "loadingMore");
  const [agents] = useDeepSubject($agents, "list");

  useEffect(() => {
    // the header's user (opened straight from a link, nothing has loaded it)
    void loadCurrentUser();
    void loadAgents();
  }, []);
  useEffect(() => {
    void loadBattles({ agentId, navigate: (href) => router.replace(href), next: agentId ? `/battles?agent=${agentId}` : "/battles" });
  }, [agentId, router]);

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Battles</h1>
          <p className="text-sm text-muted-foreground">Every battle your AIs played. Open one to go through its decisions.</p>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="battles-agent" className="text-xs">
            Agent
          </Label>
          <select
            id="battles-agent"
            className="h-8 min-w-48 rounded-lg border bg-background px-2 text-sm"
            value={agentId ?? ""}
            onChange={(event) => router.replace(event.target.value ? `${pathname}?agent=${event.target.value}` : pathname)}
          >
            <option value="">Every agent</option>
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{agentId ? (agents.find((agent) => agent.id === agentId)?.name ?? "One agent") : "All battles"}</CardTitle>
          <CardDescription>Newest first. Times are your computer&apos;s.</CardDescription>
        </CardHeader>
        <CardContent>
          {status === "loading" && list.length === 0 ? (
            <div className="h-40 animate-pulse rounded-xl bg-muted" aria-label="Loading" />
          ) : list.length === 0 ? (
            <p className="text-sm text-muted-foreground">No battle yet. Seat an AI in a game (Play) and its battles show here.</p>
          ) : (
            <ul className="flex flex-col divide-y" data-testid="battles">
              {list.map((battle) => (
                <BattleRow key={battle.id} battle={battle} />
              ))}
            </ul>
          )}
          {more && (
            <Button variant="outline" size="sm" className="mt-3" disabled={loadingMore} onClick={() => void loadMoreBattles()}>
              {loadingMore ? "Loading…" : "Older battles"}
            </Button>
          )}
        </CardContent>
      </Card>
    </main>
  );
}

const STATUS_CLASS: Record<BattleSummary["status"], string> = {
  running: "bg-emerald-500/15 text-emerald-300",
  finished: "bg-sky-500/15 text-sky-300",
  abandoned: "bg-amber-500/15 text-amber-300",
  failed: "bg-red-500/15 text-red-300",
};

export function BattleStatusBadge({ status }: { status: BattleSummary["status"] }) {
  return <span className={cn("rounded px-1.5 py-0.5 text-xs font-medium", STATUS_CLASS[status] ?? "bg-muted")}>{status}</span>;
}

/** How long it lasted (so far, for one under way). */
export function battleLength(battle: Pick<BattleSummary, "startedAt" | "endedAt">): string {
  return formatDistanceStrict(parseISO(battle.startedAt), battle.endedAt ? parseISO(battle.endedAt) : new Date());
}

function BattleRow({ battle }: { battle: BattleSummary }) {
  return (
    <li data-testid="battle-row">
      <Link href={`/battles/${battle.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3 hover:bg-muted/40 sm:px-2">
        <div className="min-w-0 flex-1 basis-56">
          <p className="flex flex-wrap items-center gap-2 font-medium">
            <span className="truncate">{battle.agentName}</span>
            <BattleStatusBadge status={battle.status} />
            {battle.result && <span className="text-sm text-muted-foreground">{battle.result}</span>}
          </p>
          <p className="text-xs text-muted-foreground">
            {format(parseISO(battle.startedAt), "PP p")} · {battleLength(battle)} · room {battle.room} · {battle.side}
            {battle.faction ? ` (${battle.faction})` : ""}
          </p>
        </div>
        <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
          {battle.scores && (
            <div>
              <dt className="sr-only">Score</dt>
              <dd className={cn(battle.scores.us > battle.scores.them ? "text-emerald-300" : battle.scores.us < battle.scores.them ? "text-red-300" : "")}>
                {Math.round(battle.scores.us)} – {Math.round(battle.scores.them)}
              </dd>
            </div>
          )}
          <div>
            <dt className="sr-only">Decisions</dt>
            <dd>
              {battle.decisions} decisions
              {battle.failed > 0 && <span className="text-destructive"> ({battle.failed} failed)</span>}
            </dd>
          </div>
          <div>
            <dt className="sr-only">Orders</dt>
            <dd>
              {battle.ordersAdmitted}/{battle.ordersSent} orders admitted
            </dd>
          </div>
        </dl>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
}
