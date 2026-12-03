"use client";

import Link from "next/link";
import { Ban, Check, CircleAlert, Clock, Coins, Flag, Radar, Swords, Users, X } from "lucide-react";
import { useDeepSubject } from "subjecto/react";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { $agents, $play } from "@/store/subjects";
import { refreshFeed, selectAgent } from "@/store/actions/play";
import type { AgentStatus, DecisionEntry, OrderOutcome, PublicAgent, PublicBattle } from "@/schemas/entities/agent";

/** The drawer's content: which AI, where it is, and every decision it made in its latest battle (newest first). */
export function DecisionFeed({ compact = false }: { compact?: boolean }) {
  const [agents] = useDeepSubject($agents, "list");
  const [agentsStatus] = useDeepSubject($agents, "status");
  const [agentId] = useDeepSubject($play, "agentId");
  const [agent] = useDeepSubject($play, "agent");
  const [battle] = useDeepSubject($play, "battle");
  const [decisions] = useDeepSubject($play, "decisions");
  const [feedStatus] = useDeepSubject($play, "feedStatus");
  const [feedError] = useDeepSubject($play, "feedError");

  if (agentsStatus === "ready" && agents.length === 0) {
    return (
      <div className="flex flex-col gap-3 p-4 text-sm">
        <p className="font-medium">No AI connected yet.</p>
        <p className="text-muted-foreground">
          Add an AI on the game&apos;s Developer page, then paste its credential on the Agents page. Claude plays its seat and its
          decisions show up here.
        </p>
        <Link href="/agents" className={buttonVariants({ size: "sm", className: "self-start" })}>
          Connect an AI
        </Link>
      </div>
    );
  }

  const newestFirst = [...decisions].reverse();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-2 border-b p-3">
        <div className="flex items-center gap-2">
          <label htmlFor={compact ? "feed-agent-mobile" : "feed-agent"} className="sr-only">
            AI
          </label>
          <select
            id={compact ? "feed-agent-mobile" : "feed-agent"}
            className="h-8 min-w-0 flex-1 rounded-lg border bg-background px-2 text-sm"
            value={agentId ?? ""}
            onChange={(event) => selectAgent(event.target.value || null)}
          >
            {agents.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
          {agent && <StatusBadge status={agent.status} />}
        </div>
        {agent && <AgentLine agent={agent} />}
        {battle && <BattleLine battle={battle} />}
      </div>

      {feedError && (
        <div role="alert" className="flex items-center gap-2 border-b px-3 py-2 text-sm text-destructive">
          <CircleAlert aria-hidden className="size-4" />
          <span className="flex-1">{feedError}</span>
          <button type="button" className="underline" onClick={() => void refreshFeed()}>
            Retry
          </button>
        </div>
      )}

      <ol aria-label="Decisions, newest first" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3" data-testid="decision-list">
        {newestFirst.map((decision) => (
          <DecisionCard key={decision.id} decision={decision} />
        ))}
        {newestFirst.length === 0 && (
          <li className="text-sm text-muted-foreground">
            {feedStatus === "loading"
              ? "Loading…"
              : battle
                ? "No decisions yet in this battle."
                : "No battle yet. Host a room in the game, seat this AI, and start: its decisions appear here."}
          </li>
        )}
      </ol>
    </div>
  );
}

const STATUS_STYLE: Record<AgentStatus, string> = {
  offline: "bg-muted text-muted-foreground",
  waiting: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100",
  seated: "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-100",
  playing: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100",
  error: "bg-destructive/10 text-destructive",
};

export function StatusBadge({ status }: { status: AgentStatus }) {
  return (
    <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium capitalize", STATUS_STYLE[status])} data-testid="agent-status">
      {status}
    </span>
  );
}

function AgentLine({ agent }: { agent: PublicAgent }) {
  const who =
    agent.commander === "claude"
      ? `Claude CLI${agent.model ? ` (${agent.model})` : ""}`
      : agent.commander === "tnn"
        ? `Tiny net${agent.networkId ? "" : " (no network: pick one on Agents)"}`
        : "Scripted baseline";
  return (
    <p className="text-xs text-muted-foreground">
      {who} · every {agent.decisionIntervalS}s{!agent.enabled && " · disabled"}
      {agent.statusDetail && <span className="block">{agent.statusDetail}</span>}
    </p>
  );
}

function BattleLine({ battle }: { battle: PublicBattle }) {
  const outcome =
    battle.status === "running"
      ? "in progress"
      : battle.result
        ? battle.result === "won"
          ? "won"
          : battle.result === "lost"
            ? "lost"
            : "draw"
        : battle.status;
  return (
    <p className="text-xs">
      <span className="font-medium">Room {battle.room}</span> · {battle.side}
      {battle.faction && ` (${battle.faction})`} · {outcome}
      {battle.scores && ` · score ${battle.scores.us}–${battle.scores.them}`}
    </p>
  );
}

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

function DecisionCard({ decision }: { decision: DecisionEntry }) {
  const snapshot = decision.snapshot;
  const admitted = decision.outcomes.filter((outcome) => outcome.status === "admitted").length;
  return (
    <li className="rounded-lg border bg-card p-3 text-sm shadow-xs" data-testid="decision">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span className="font-mono text-foreground">{snapshot ? clock(snapshot.timeS) : `tick ${decision.tick}`}</span>
        {snapshot && <span className="rounded bg-muted px-1.5 py-0.5">{snapshot.phase}</span>}
        <span>{decision.model ?? decision.commander}</span>
        <span className="ml-auto inline-flex items-center gap-1">
          <Clock aria-hidden className="size-3" />
          {(decision.durationMs / 1000).toFixed(1)}s
        </span>
      </div>

      {decision.rationale && <p className="mt-2 leading-snug">{decision.rationale}</p>}
      {decision.error && (
        <p className="mt-2 flex items-start gap-1.5 text-destructive">
          <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {decision.error}
        </p>
      )}

      {decision.outcomes.length > 0 && (
        <div className="mt-2">
          <p className="text-xs text-muted-foreground">
            Orders ({admitted}/{decision.outcomes.length} admitted)
          </p>
          <ul className="mt-1 flex flex-col gap-1">
            {decision.outcomes.map((outcome, index) => (
              <OutcomeLine key={index} outcome={outcome} />
            ))}
          </ul>
        </div>
      )}

      {decision.plan && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-muted-foreground">Plan</summary>
          <p className="mt-1 whitespace-pre-line">{decision.plan}</p>
        </details>
      )}

      {snapshot && (
        <dl className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {snapshot.credits !== null && <Stat icon={Coins} label="Credits" value={`${snapshot.credits} cr`} />}
          <Stat icon={Users} label="Units" value={`${snapshot.ownUnits}${snapshot.pending ? ` +${snapshot.pending}` : ""}`} />
          <Stat icon={Swords} label="Enemies seen" value={String(snapshot.enemies)} />
          <Stat icon={Radar} label="Contacts" value={String(snapshot.contacts)} />
          <Stat
            icon={Flag}
            label="Objectives us / them / neutral"
            value={`${snapshot.objectives.us}/${snapshot.objectives.them}/${snapshot.objectives.neutral}`}
          />
        </dl>
      )}
    </li>
  );
}

function OutcomeLine({ outcome }: { outcome: OrderOutcome }) {
  const Icon = outcome.status === "admitted" ? Check : outcome.status === "refused" ? X : Ban;
  return (
    <li className="flex items-start gap-1.5" data-status={outcome.status}>
      <Icon
        aria-label={outcome.status}
        className={cn(
          "mt-0.5 size-3.5 shrink-0",
          outcome.status === "admitted" ? "text-emerald-600" : outcome.status === "refused" ? "text-destructive" : "text-muted-foreground",
        )}
      />
      <span className="min-w-0">
        {outcome.label}
        {outcome.error && <span className="text-destructive"> ({outcome.error})</span>}
        {outcome.refusedUnits.length > 0 && (
          <span className="block text-xs text-muted-foreground">refused by {outcome.refusedUnits.join("; ")}</span>
        )}
      </span>
    </li>
  );
}

function Stat({ icon: Icon, label, value }: { icon: typeof Coins; label: string; value: string }) {
  return (
    <div className="inline-flex items-center gap-1" title={label}>
      <dt>
        <Icon aria-hidden className="size-3" />
        <span className="sr-only">{label}</span>
      </dt>
      <dd>{value}</dd>
    </div>
  );
}
