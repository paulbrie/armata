"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useDeepSubject } from "subjecto/react";
import { format, parseISO } from "date-fns";
import { ArrowLeft, Ban, Check, ChevronDown, ChevronRight, CircleAlert, RefreshCw, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { withBasePath } from "@/lib/base-path";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { BattleStatusBadge, battleLength } from "@/components/battles/battles-view";
import type { DecisionEntry, OrderOutcome } from "@/schemas/entities/agent";
import { $battleReview } from "@/store/subjects";
import { loadDecisionDetail, loadDecisionDetails, openBattle } from "@/store/actions/battles";
import { loadCurrentUser } from "@/store/actions/auth";

/** Battle time as m:ss. */
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** A decision worth a look: it failed, or an order of it wasn't carried out whole. */
const troubled = (decision: DecisionEntry) =>
  Boolean(decision.error) || decision.outcomes.some((outcome) => outcome.status !== "admitted" || outcome.refusedUnits.length > 0);

/**
 * #457, /battles/[id]: one battle and every decision its AI made, oldest first. Each decision opens on what it decided
 * and why, its orders as the game answered them, and (loaded then) what it saw and the orders exactly as sent.
 */
export function BattleReviewView() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [battle] = useDeepSubject($battleReview, "battle");
  const [decisions] = useDeepSubject($battleReview, "decisions");
  const [status] = useDeepSubject($battleReview, "status");
  const [error] = useDeepSubject($battleReview, "error");
  const [onlyTroubled, setOnlyTroubled] = useState(false);
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());

  useEffect(() => {
    // the header's user (opened straight from a link, nothing has loaded it)
    void loadCurrentUser();
  }, []);
  useEffect(() => {
    void openBattle(id, { navigate: (href) => router.replace(href) });
  }, [id, router]);

  const shown = onlyTroubled ? decisions.filter(troubled) : decisions;
  const toggle = (decisionId: number) => {
    const next = new Set(open);
    if (next.has(decisionId)) next.delete(decisionId);
    else {
      next.add(decisionId);
      void loadDecisionDetail(decisionId);
    }
    setOpen(next);
  };

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-6 sm:px-6">
      <Link href="/battles" className="flex items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft aria-hidden className="size-4" />
        Battles
      </Link>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <h1 className="truncate">{battle ? `${battle.agentName} · room ${battle.room}` : status === "error" ? "Battle" : "Loading…"}</h1>
            {battle && <BattleStatusBadge status={battle.status} />}
          </CardTitle>
          {battle && (
            <CardDescription>
              {format(parseISO(battle.startedAt), "PPpp")} · {battleLength(battle)} · {battle.side}
              {battle.faction ? ` (${battle.faction})` : ""}
              {battle.result ? ` · ${battle.result}` : ""}
              {battle.scores ? ` · score ${Math.round(battle.scores.us)} – ${Math.round(battle.scores.them)}` : ""}
            </CardDescription>
          )}
        </CardHeader>
        {battle && (
          <CardContent className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <span>
              {battle.decisions} decisions
              {battle.failed > 0 && <span className="text-destructive"> ({battle.failed} failed)</span>}
            </span>
            <span>
              {battle.ordersAdmitted}/{battle.ordersSent} orders admitted
            </span>
            <Link href={`/agents/${battle.agentId}`} className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
              The agent and its log
            </Link>
            {battle.status === "running" && (
              <Button variant="outline" size="sm" className="ml-auto" disabled={status === "loading"} onClick={() => void openBattle(id)}>
                <RefreshCw aria-hidden />
                Newer decisions
              </Button>
            )}
          </CardContent>
        )}
      </Card>

      {decisions.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={onlyTroubled} onChange={(event) => setOnlyTroubled(event.target.checked)} />
            Only the ones with a problem ({decisions.filter(troubled).length})
          </label>
          <span className="ml-auto flex gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void loadDecisionDetails(shown.map((decision) => decision.id));
                setOpen(new Set(shown.map((decision) => decision.id)));
              }}
            >
              Open all
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setOpen(new Set())}>
              Close all
            </Button>
          </span>
        </div>
      )}

      {status === "loading" && decisions.length === 0 ? (
        <div className="h-40 animate-pulse rounded-xl bg-muted" aria-label="Loading" />
      ) : battle && decisions.length === 0 ? (
        <p className="text-sm text-muted-foreground">No decision was recorded in this battle.</p>
      ) : (
        <ol className="flex flex-col gap-2" data-testid="battle-decisions">
          {shown.map((decision) => (
            <DecisionRow
              key={decision.id}
              decision={decision}
              index={decisions.indexOf(decision) + 1}
              agentId={battle?.agentId ?? null}
              open={open.has(decision.id)}
              onToggle={() => toggle(decision.id)}
            />
          ))}
        </ol>
      )}
    </main>
  );
}

function DecisionRow({
  decision,
  index,
  agentId,
  open,
  onToggle,
}: {
  decision: DecisionEntry;
  index: number;
  agentId: string | null;
  open: boolean;
  onToggle: () => void;
}) {
  const snapshot = decision.snapshot;
  const admitted = decision.outcomes.filter((outcome) => outcome.status === "admitted").length;
  const bad = troubled(decision);
  return (
    <li className={cn("rounded-lg border bg-card text-sm", bad && "border-destructive/40")} data-testid="battle-decision">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-left hover:bg-muted/40"
      >
        {open ? <ChevronDown aria-hidden className="size-4 shrink-0" /> : <ChevronRight aria-hidden className="size-4 shrink-0" />}
        <span className="w-8 text-xs text-muted-foreground tabular-nums">#{index}</span>
        <span className="font-mono">{snapshot ? clock(snapshot.timeS) : `tick ${decision.tick}`}</span>
        {snapshot && <span className="rounded bg-muted px-1.5 py-0.5 text-xs">{snapshot.phase}</span>}
        <span className="min-w-0 flex-1 basis-48 truncate text-muted-foreground">{decision.error ?? decision.rationale}</span>
        <span className={cn("text-xs tabular-nums", decision.outcomes.length && admitted < decision.outcomes.length ? "text-destructive" : "text-muted-foreground")}>
          {admitted}/{decision.outcomes.length} orders
        </span>
        {decision.error && <CircleAlert aria-label="failed" className="size-4 text-destructive" />}
        <span className="text-xs text-muted-foreground tabular-nums">{(decision.durationMs / 1000).toFixed(1)}s</span>
      </button>
      {open && <DecisionBody decision={decision} agentId={agentId} />}
    </li>
  );
}

function DecisionBody({ decision, agentId }: { decision: DecisionEntry; agentId: string | null }) {
  const [details] = useDeepSubject($battleReview, "details");
  const detail = details[String(decision.id)];
  const snapshot = decision.snapshot;
  return (
    <div className="flex flex-col gap-3 border-t px-3 py-3">
      <p className="text-xs text-muted-foreground">
        {decision.model ?? decision.commander} · tick {decision.tick} · {format(parseISO(decision.createdAt), "pp")}
        {snapshot &&
          ` · ${snapshot.credits ?? "?"} cr · ${snapshot.ownUnits} units${snapshot.pending ? ` (+${snapshot.pending} coming)` : ""} · ` +
            `${snapshot.enemies} enemies seen, ${snapshot.contacts} contacts · objectives ${snapshot.objectives.us}/${snapshot.objectives.them}/${snapshot.objectives.neutral} (us/them/neutral)`}
      </p>
      {decision.error && (
        <p className="flex items-start gap-1.5 text-destructive">
          <CircleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {decision.error}
        </p>
      )}
      <Field label="Rationale" text={decision.rationale} />
      <Field label="Why these choices" text={decision.explanation} />
      <Field label="Plan" text={decision.plan} />
      {decision.instructions.length > 0 && (
        <div>
          <p className="text-xs font-medium text-muted-foreground">Instructions it had</p>
          <ul className="mt-1 list-disc pl-5">
            {decision.instructions.map((text, index) => (
              <li key={index}>{text}</li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <p className="text-xs font-medium text-muted-foreground">Orders, as the game answered</p>
        {decision.outcomes.length === 0 ? (
          <p className="mt-1 text-muted-foreground">None</p>
        ) : (
          <ul className="mt-1 flex flex-col gap-1">
            {decision.outcomes.map((outcome, index) => (
              <OutcomeLine key={index} outcome={outcome} />
            ))}
          </ul>
        )}
      </div>
      {decision.hasPayload && agentId && (
        <a
          href={withBasePath(`/api/agents/${agentId}/decisions/${decision.id}/payload`)}
          target="_blank"
          rel="noreferrer"
          className="self-start text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          What it was sent (the prompt, in a new tab)
        </a>
      )}
      <div className="flex flex-col gap-2">
        {!detail || detail.status === "loading" ? (
          <p className="text-xs text-muted-foreground">Loading what it saw…</p>
        ) : detail.status === "error" ? (
          <p className="text-xs text-destructive">{detail.error}</p>
        ) : (
          <>
            {/* #465: with the detail, not in the list (they'd repeat in every decision) */}
            <Field label="General instructions it had" text={detail.generalInstructions} />
            <Json label="What it saw (the situation)" value={detail.situation} />
            <Json label="Orders exactly as sent" value={detail.orders} />
          </>
        )}
      </div>
    </div>
  );
}

function Field({ label, text }: { label: string; text: string }) {
  if (!text.trim()) return null;
  return (
    <div>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-0.5 leading-snug whitespace-pre-line">{text}</p>
    </div>
  );
}

function Json({ label, value }: { label: string; value: unknown }) {
  return (
    <details>
      <summary className="cursor-pointer text-xs font-medium text-muted-foreground">{label}</summary>
      <pre className="mt-1 max-h-96 overflow-auto rounded-md bg-muted p-2 font-mono text-xs leading-relaxed">{JSON.stringify(value, null, 2)}</pre>
    </details>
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
          outcome.status === "admitted" ? "text-emerald-500" : outcome.status === "refused" ? "text-destructive" : "text-muted-foreground",
        )}
      />
      <span className="min-w-0">
        {outcome.label}
        {outcome.error && <span className="text-destructive"> ({outcome.error})</span>}
        {outcome.refusedUnits.length > 0 && <span className="block text-xs text-muted-foreground">refused by {outcome.refusedUnits.join("; ")}</span>}
      </span>
    </li>
  );
}
