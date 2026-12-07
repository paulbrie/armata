"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useDeepSubject } from "subjecto/react";
import { format, parseISO } from "date-fns";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatLogData } from "@/lib/agent-logs/format";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/play/decision-feed";
import type { AgentLogLine } from "@/schemas/entities/agent";
import { $agentLog } from "@/store/subjects";
import { openAgentLog, stopAgentLog } from "@/store/actions/agent-log";

const LEVEL_CLASS: Record<AgentLogLine["level"], string> = {
  trace: "text-muted-foreground",
  debug: "text-muted-foreground",
  info: "text-sky-300",
  warn: "text-amber-300",
  error: "text-red-400",
  fatal: "text-red-400",
};

/**
 * #448, /agents/[id]: one agent as it is now and its own log (what the agent worker logged for it: seated, battle
 * started, each decision, a dropped stream, an error), live while the page is open. One layout for every screen.
 */
export function AgentLogView() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [agent] = useDeepSubject($agentLog, "agent");
  const [status] = useDeepSubject($agentLog, "status");
  const [error] = useDeepSubject($agentLog, "error");

  useEffect(() => {
    void openAgentLog(id, { navigate: (href) => router.replace(href) });
    return () => stopAgentLog();
  }, [id, router]);

  const playing = agent?.status === "playing";
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 px-4 py-6 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href="/agents" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft aria-hidden className="size-4" />
          Agents
        </Link>
        {/* #457: its battles, each one's decisions to go through */}
        <Link href={`/battles?agent=${id}`} className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
          Its battles
        </Link>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <h1 className="truncate">{agent?.name ?? (status === "error" ? "Agent" : "Loading…")}</h1>
            {agent && <StatusBadge status={agent.status} />}
          </CardTitle>
          {agent && (
            <CardDescription>
              {agent.statusDetail ?? (agent.enabled ? "Not seated" : "Disabled")}
              {agent.room && ` · room ${agent.room}`}
            </CardDescription>
          )}
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <div className="flex items-center gap-2">
            <h2 className="font-medium">Log</h2>
            {playing ? (
              <span className="flex items-center gap-1.5 text-xs text-emerald-400" data-testid="agent-log-live">
                <span aria-hidden className="size-2 animate-pulse rounded-full bg-emerald-400" />
                Live: in battle
              </span>
            ) : (
              agent && <span className="text-xs text-muted-foreground">Not in battle: its latest lines (a day&apos;s worth)</span>
            )}
          </div>
          <LogLines />
        </CardContent>
      </Card>
    </main>
  );
}

function LogLines() {
  const [lines] = useDeepSubject($agentLog, "lines");
  const [status] = useDeepSubject($agentLog, "status");
  const box = useRef<HTMLOListElement>(null);
  const stick = useRef(true);

  // follow new lines while scrolled to the bottom; leave the reader where they are otherwise
  useEffect(() => {
    const element = box.current;
    if (element && stick.current) element.scrollTop = element.scrollHeight;
  }, [lines.length]);

  if (status === "ready" && !lines.length) {
    return <p className="text-muted-foreground">Nothing logged yet. Lines show here as soon as the agent worker plays this agent.</p>;
  }
  return (
    <ol
      ref={box}
      data-testid="agent-log"
      aria-live="polite"
      onScroll={(event) => {
        const element = event.currentTarget;
        stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 40;
      }}
      className="flex max-h-[70vh] min-h-48 flex-col overflow-y-auto rounded-lg border bg-black/30 p-2 font-mono text-xs"
    >
      {lines.map((line) => (
        <li key={line.id} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 py-0.5 sm:grid-cols-[auto_3rem_minmax(0,1fr)]">
          <time dateTime={line.createdAt} className="text-muted-foreground tabular-nums">
            {format(parseISO(line.createdAt), "HH:mm:ss")}
          </time>
          <span className={cn("hidden uppercase sm:inline", LEVEL_CLASS[line.level])}>{line.level}</span>
          <span className="break-words">
            <span className={cn(line.level === "info" || line.level === "debug" || line.level === "trace" ? "text-foreground" : LEVEL_CLASS[line.level])}>
              {line.msg}
            </span>
            {formatLogData(line.data).map(({ key, value }) => (
              <span key={key} className="text-muted-foreground">
                {" "}
                {key}=<span className="text-foreground/80">{value}</span>
              </span>
            ))}
          </span>
        </li>
      ))}
    </ol>
  );
}
