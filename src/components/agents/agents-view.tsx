"use client";

import { useEffect } from "react";
import Link from "next/link";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { useDeepSubject } from "subjecto/react";
import { formatDistanceToNow, parseISO } from "date-fns";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/play/decision-feed";
import { CreateAgentRequestSchema } from "@/schemas/api/agents";
import type { PublicAgent } from "@/schemas/entities/agent";
import { $agents } from "@/store/subjects";
import { changeAgent, connectAgent, loadAgents, removeAgent } from "@/store/actions/agents";
import { ExtensionCard } from "@/components/agents/extension-card";

const selectClass = "h-8 w-full rounded-lg border bg-background px-2 text-sm";

export function AgentsView() {
  const [list] = useDeepSubject($agents, "list");
  const [status] = useDeepSubject($agents, "status");
  const [error] = useDeepSubject($agents, "error");

  useEffect(() => {
    void loadAgents();
  }, []);

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Agents</h1>
          <p className="text-muted-foreground">AIs that play Armata: Claude (through Claude Code&apos;s CLI) or the scripted baseline.</p>
        </div>
        <Link href="/play" className={buttonVariants({ variant: "outline" })}>
          Open the game
        </Link>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_1fr]">
        <SetupSteps />
        <ConnectForm />
      </div>

      <div className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Your AIs</h2>
        {status === "loading" && list.length === 0 && <div className="h-24 animate-pulse rounded-xl bg-muted" aria-label="Loading" />}
        {status === "ready" && list.length === 0 && <p className="text-sm text-muted-foreground">None connected yet.</p>}
        <ul className="grid gap-3 md:grid-cols-2" data-testid="agent-list">
          {list.map((agent) => (
            <AgentCard key={agent.id} agent={agent} />
          ))}
        </ul>
      </div>

      <ExtensionCard />
    </section>
  );
}

function SetupSteps() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>How it plays</CardTitle>
        <CardDescription>Armata seats AIs by a credential its Developer page makes.</CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm">
          <li>
            On <Link href="/play" className="underline">Play</Link>, open <b>Developer (Your AIs)</b> in the game, add an AI (say
            “Claude”) and copy its credential. Add it there, inside the frame: the game keeps its AIs in that browser&apos;s storage.
          </li>
          <li>Paste the credential here. The agent worker (<code>npm run agent</code>) starts waiting to be seated with it.</li>
          <li>
            In the game, host a room, pick your AI for the other side&apos;s seat, give your own side the built-in AI if you want to
            watch, ready and start.
          </li>
          <li>The worker plays the seat. Every few seconds it asks the commander for orders. Each decision shows in the drawer on Play.</li>
        </ol>
      </CardContent>
    </Card>
  );
}

function ConnectForm() {
  const [saving] = useDeepSubject($agents, "saving");
  const [formError] = useDeepSubject($agents, "formError");
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(CreateAgentRequestSchema),
    defaultValues: { name: "Claude", credential: "", commander: "claude" as const, model: "sonnet", decisionIntervalS: 15 },
  });

  const onSubmit = handleSubmit(async (values) => {
    if (await connectAgent(values)) reset();
  });

  const field = (name: keyof typeof errors) =>
    errors[name] ? { "aria-invalid": true, "aria-describedby": `agent-${name}-error` } : {};
  const fieldError = (name: keyof typeof errors) =>
    errors[name] && (
      <p id={`agent-${name}-error`} className="text-sm text-destructive">
        {errors[name]?.message}
      </p>
    );

  return (
    <Card>
      <CardHeader>
        <CardTitle>Connect an AI</CardTitle>
        <CardDescription>The credential stays on the server: whoever holds it plays as the AI.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="agent-name">Name</Label>
            <Input id="agent-name" autoComplete="off" {...field("name")} {...register("name")} />
            {fieldError("name")}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="agent-credential">Credential</Label>
            <Input
              id="agent-credential"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="32 hexadecimal digits"
              {...field("credential")}
              {...register("credential")}
            />
            {fieldError("credential")}
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="agent-commander">Commander</Label>
              <select id="agent-commander" className={selectClass} {...register("commander")}>
                <option value="claude">Claude CLI</option>
                <option value="scripted">Scripted</option>
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="agent-model">Model</Label>
              <Input id="agent-model" placeholder="sonnet" {...field("model")} {...register("model")} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="agent-interval">Every (s)</Label>
              <Input id="agent-interval" type="number" min={5} max={300} {...field("decisionIntervalS")} {...register("decisionIntervalS")} />
            </div>
          </div>
          {fieldError("model")}
          {fieldError("decisionIntervalS")}
          {formError && (
            <p role="alert" className="text-sm text-destructive">
              {formError}
            </p>
          )}
          <Button type="submit" disabled={saving} className="self-start">
            {saving ? "Connecting…" : "Connect"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function AgentCard({ agent }: { agent: PublicAgent }) {
  const [busyIds] = useDeepSubject($agents, "busyIds");
  const busy = busyIds.includes(agent.id);
  return (
    <li>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <span className="truncate">{agent.name}</span>
            <StatusBadge status={agent.status} />
          </CardTitle>
          <CardDescription>
            Credential ••••{agent.credentialHint}
            {agent.lastSeenAt && ` · worker seen ${formatDistanceToNow(parseISO(agent.lastSeenAt), { addSuffix: true })}`}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          {agent.statusDetail && <p className="text-muted-foreground">{agent.statusDetail}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor={`commander-${agent.id}`}>
              Commander
            </label>
            <select
              id={`commander-${agent.id}`}
              className="h-7 rounded-lg border bg-background px-2 text-sm"
              value={agent.commander}
              disabled={busy}
              onChange={(event) => void changeAgent(agent.id, { commander: event.target.value as PublicAgent["commander"] })}
            >
              <option value="claude">Claude CLI{agent.model ? ` (${agent.model})` : ""}</option>
              <option value="scripted">Scripted</option>
            </select>
            <span className="text-muted-foreground">every {agent.decisionIntervalS}s</span>
            <div className="ml-auto flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => void changeAgent(agent.id, { enabled: !agent.enabled })}
              >
                {agent.enabled ? "Disable" : "Enable"}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                disabled={busy}
                onClick={() => {
                  if (window.confirm(`Disconnect ${agent.name}? Its battles and decisions are deleted too.`)) void removeAgent(agent.id);
                }}
              >
                Disconnect
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </li>
  );
}
