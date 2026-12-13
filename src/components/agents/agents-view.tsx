"use client";

import { useEffect } from "react";
import Link from "next/link";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch } from "react-hook-form";
import { useDeepSubject } from "subjecto/react";
import { formatDistanceToNow, parseISO } from "date-fns";
import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { StatusBadge } from "@/components/play/decision-feed";
import { z } from "zod";
import { CreateAgentRequestSchema } from "@/schemas/api/agents";
import {
  CLAUDE_MODELS,
  DOCTRINE_MAX_CHARS,
  DoctrineSchema,
  GENERAL_INSTRUCTIONS_MAX_CHARS,
  GeneralInstructionsSchema,
  type PublicAgent,
} from "@/schemas/entities/agent";
import { DOCTRINE } from "@/lib/armata/commanders/doctrine";
import type { ExposedNetwork, PublicNetwork } from "@/schemas/entities/tnn";
import { $agents, $lab } from "@/store/subjects";
import {
  changeAgent,
  closeDoctrine,
  connectAgent,
  loadAgentLiteNetworks,
  loadAgentSharedNetworks,
  loadAgents,
  openDoctrine,
  removeAgent,
  saveDoctrine,
} from "@/store/actions/agents";
import type { ExposedLiteNetwork, LiteNetworkSummary } from "@/schemas/api/lite";
import { loadNetworks } from "@/store/actions/lab";
import { ExtensionCard } from "@/components/agents/extension-card";
import { DuelCard } from "@/components/agents/duel-card";

const selectClass = "h-8 w-full rounded-lg border bg-background px-2 text-sm";

export function AgentsView() {
  const [list] = useDeepSubject($agents, "list");
  const [status] = useDeepSubject($agents, "status");
  const [error] = useDeepSubject($agents, "error");

  useEffect(() => {
    void loadAgents();
    void loadNetworks();
    void loadAgentLiteNetworks();
    void loadAgentSharedNetworks();
  }, []);

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Agents</h1>
          <p className="text-muted-foreground">AIs that play Armata: Claude (through Claude Code&apos;s CLI), the scripted baseline, a tiny net trained in the{" "}
            <Link href="/lab" className="underline">
              Lab
            </Link>
            , or networks trained on{" "}
            <Link href="/training" className="underline">
              Training
            </Link>{" "}
            (a commander and one network per kind of unit, acting every second).</p>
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

      <DuelCard />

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
  const { tnn, lite } = usePlayable();
  const {
    register,
    handleSubmit,
    reset,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(CreateAgentRequestSchema),
    defaultValues: {
      name: "Claude",
      credential: "",
      commander: "claude" as PublicAgent["commander"],
      model: "sonnet",
      decisionIntervalS: 15,
      networkId: null as string | null,
      liteNetworkId: null as string | null,
    },
  });
  const commander = useWatch({ control, name: "commander" });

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
          <div className={cn("grid gap-3", commander === "claude" ? "grid-cols-3" : "grid-cols-2")}>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="agent-commander">Commander</Label>
              <select id="agent-commander" className={selectClass} {...register("commander")}>
                <option value="claude">Claude CLI</option>
                <option value="scripted">Scripted</option>
                <option value="tnn">Tiny net</option>
                <option value="lite">Training network</option>
              </select>
            </div>
            {/* only Claude has a model: hidden, it isn't sent (shouldUnregister), and comes back as "sonnet" */}
            {commander === "claude" && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="agent-model">Model</Label>
                <select id="agent-model" className={selectClass} defaultValue="sonnet" {...field("model")} {...register("model", { shouldUnregister: true })}>
                  {CLAUDE_MODELS.map((model) => (
                    <option key={model.value} value={model.value}>
                      {model.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="agent-interval">Every (s)</Label>
              <Input id="agent-interval" type="number" min={5} max={300} {...field("decisionIntervalS")} {...register("decisionIntervalS")} />
            </div>
          </div>
          {commander === "tnn" && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="agent-network">Network</Label>
              <select
                id="agent-network"
                className={selectClass}
                {...field("networkId")}
                {...register("networkId", { setValueAs: (value: string) => value || null })}
              >
                <option value="">{tnn.any ? "Pick a network" : "None yet: train one in the Lab"}</option>
                <TnnOptions />
              </select>
              <SharedHint />
              {fieldError("networkId")}
            </div>
          )}
          {commander === "lite" && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="agent-lite-network">Network</Label>
              <select
                id="agent-lite-network"
                className={selectClass}
                {...field("liteNetworkId")}
                {...register("liteNetworkId", { setValueAs: (value: string) => value || null })}
              >
                <option value="">{lite.any ? "Pick a network" : "None yet: save one on Training"}</option>
                <LiteOptions />
              </select>
              <SharedHint />
              <p className="text-xs text-muted-foreground">It acts every second, as in training; “Every (s)” is how often a decision is written to the feed.</p>
              {fieldError("liteNetworkId")}
            </div>
          )}
          {commander === "claude" && fieldError("model")}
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

/** "Scout v2 · gen 14 · 2/2 won" */
function networkLabel(network: PublicNetwork): string {
  const exam = network.exam ? ` · ${network.exam.wins}/${network.exam.games} won` : "";
  return `${network.name}${network.generation != null ? ` · gen ${network.generation}` : ""}${exam}`;
}

/** "T8.10 · gen 104 · 2/3 won" (#767: a save from /training) */
function liteNetworkLabel(network: LiteNetworkSummary | ExposedLiteNetwork): string {
  const won = network.wins !== null && network.maps ? ` · ${network.wins}/${network.maps} won` : "";
  return `${network.name} · gen ${network.generation}${won}`;
}

/** #910: "… · by Ana Lopes", who trained a network shown on /networks */
const byLine = (network: ExposedNetwork | ExposedLiteNetwork) => ` · by ${network.trainedBy ?? "a player"}`;

/** "Scout v2 · gen 14 · 2/2 won · by Ana Lopes" (#910: a tiny net shown on /networks) */
function sharedNetworkLabel(network: ExposedNetwork): string {
  const exam = network.exam ? ` · ${network.exam.wins}/${network.exam.games} won` : "";
  return `${network.name}${network.generation != null ? ` · gen ${network.generation}` : ""}${exam}${byLine(network)}`;
}

/**
 * The networks an agent may play (#910): its owner's, and those shown on /networks by others (one's own shown there is
 * listed once, under "Yours"). `any`: one to pick at all; `first`: the one a commander switched to takes.
 */
function usePlayable() {
  const [networks] = useDeepSubject($lab, "networks");
  const [liteNetworks] = useDeepSubject($agents, "liteNetworks");
  const [shared] = useDeepSubject($agents, "shared");
  const [others] = useDeepSubject($agents, "others");
  const own = new Set([...networks.map((network) => network.id), ...liteNetworks.map((network) => network.id)]);
  const sharedTnn = shared.tnn.filter((network) => !own.has(network.id));
  const sharedLite = shared.lite.filter((network) => !own.has(network.id));
  // #925: every other player's (an admin, or an account let see them all), each listed once
  const listed = new Set([...own, ...sharedTnn.map((network) => network.id), ...sharedLite.map((network) => network.id)]);
  const otherTnn = others.tnn.filter((network) => !listed.has(network.id));
  const otherLite = others.lite.filter((network) => !listed.has(network.id));
  return {
    tnn: {
      own: networks,
      shared: sharedTnn,
      others: otherTnn,
      any: networks.length + sharedTnn.length + otherTnn.length > 0,
      first: networks[0]?.id ?? sharedTnn[0]?.id ?? otherTnn[0]?.id,
    },
    lite: {
      own: liteNetworks,
      shared: sharedLite,
      others: otherLite,
      any: liteNetworks.length + sharedLite.length + otherLite.length > 0,
      first: liteNetworks[0]?.id ?? sharedLite[0]?.id ?? otherLite[0]?.id,
    },
  };
}

/** #925: "Scout v2 · gen 14", another player's network (never who owns it) */
const otherNetworkLabel = (network: { name: string; generation: number | null; wins?: number | null; maps?: number | null }) =>
  `${network.name}${network.generation != null ? ` · gen ${network.generation}` : ""}${network.wins != null && network.maps ? ` · ${network.wins}/${network.maps} won` : ""}`;

const OTHERS_LABEL = "Other players' (you see every network)";

/** One picked that isn't listed (taken off /networks since, or an admin's agent on another's): kept as it is. */
function UnlistedOption({ id, listed }: { id: string | null | undefined; listed: { id: string }[] }) {
  if (!id || listed.some((network) => network.id === id)) return null;
  return <option value={id}>Its network (not listed now)</option>;
}

/** A tiny net's options: yours, then those shown on /networks, with who trained them (#910). */
function TnnOptions({ current }: { current?: string | null }) {
  const { tnn } = usePlayable();
  return (
    <>
      <UnlistedOption id={current} listed={[...tnn.own, ...tnn.shared, ...tnn.others]} />
      {tnn.own.length > 0 && (
        <optgroup label="Yours">
          {tnn.own.map((network) => (
            <option key={network.id} value={network.id}>
              {networkLabel(network)}
            </option>
          ))}
        </optgroup>
      )}
      {tnn.shared.length > 0 && (
        <optgroup label="Shared on /networks">
          {tnn.shared.map((network) => (
            <option key={network.id} value={network.id}>
              {sharedNetworkLabel(network)}
            </option>
          ))}
        </optgroup>
      )}
      {tnn.others.length > 0 && (
        <optgroup label={OTHERS_LABEL}>
          {tnn.others.map((network) => (
            <option key={network.id} value={network.id}>
              {otherNetworkLabel(network)}
            </option>
          ))}
        </optgroup>
      )}
    </>
  );
}

/** A Training network's options (battlegroups): yours, then those shown on /networks, with who trained them (#910). */
function LiteOptions({ current }: { current?: string | null }) {
  const { lite } = usePlayable();
  return (
    <>
      <UnlistedOption id={current} listed={[...lite.own, ...lite.shared, ...lite.others]} />
      {lite.own.length > 0 && (
        <optgroup label="Yours">
          {lite.own.map((network) => (
            <option key={network.id} value={network.id}>
              {liteNetworkLabel(network)}
            </option>
          ))}
        </optgroup>
      )}
      {lite.shared.length > 0 && (
        <optgroup label="Shared on /networks">
          {lite.shared.map((network) => (
            <option key={network.id} value={network.id}>
              {liteNetworkLabel(network)}
              {byLine(network)}
            </option>
          ))}
        </optgroup>
      )}
      {lite.others.length > 0 && (
        <optgroup label={OTHERS_LABEL}>
          {lite.others.map((network) => (
            <option key={network.id} value={network.id}>
              {otherNetworkLabel(network)}
            </option>
          ))}
        </optgroup>
      )}
    </>
  );
}

function SharedHint() {
  return (
    <p className="text-xs text-muted-foreground">
      Yours, or one that its trainer shares on{" "}
      <Link href="/networks" className="underline">
        Networks
      </Link>{" "}
      (who trained it is beside its name).
    </p>
  );
}

function AgentCard({ agent }: { agent: PublicAgent }) {
  const [busyIds] = useDeepSubject($agents, "busyIds");
  const { tnn, lite } = usePlayable();
  const busy = busyIds.includes(agent.id);
  return (
    <li>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Link href={`/agents/${agent.id}`} className="truncate underline-offset-4 hover:underline">
              {agent.name}
            </Link>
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
              onChange={(event) => {
                const commander = event.target.value as PublicAgent["commander"];
                // a tiny net needs its network: the one it had, or the newest kept, else the latest shared (a Training network likewise)
                const networkId = commander === "tnn" ? (agent.networkId ?? tnn.first) : undefined;
                const liteNetworkId = commander === "lite" ? (agent.liteNetworkId ?? lite.first) : undefined;
                void changeAgent(agent.id, networkId ? { commander, networkId } : liteNetworkId ? { commander, liteNetworkId } : { commander });
              }}
            >
              <option value="claude">Claude CLI</option>
              <option value="scripted">Scripted</option>
              <option value="tnn" disabled={!tnn.any && agent.commander !== "tnn"}>
                Tiny net{tnn.any ? "" : " (train one in the Lab)"}
              </option>
              <option value="lite" disabled={!lite.any && agent.commander !== "lite"}>
                Training network{lite.any ? "" : " (save one on Training)"}
              </option>
            </select>
            {agent.commander === "claude" && (
              <>
                <label className="sr-only" htmlFor={`model-${agent.id}`}>
                  Model
                </label>
                <select
                  id={`model-${agent.id}`}
                  className="h-7 rounded-lg border bg-background px-2 text-sm"
                  value={agent.model ?? ""}
                  disabled={busy}
                  onChange={(event) => void changeAgent(agent.id, { model: event.target.value })}
                >
                  {!agent.model && <option value="">Default model</option>}
                  {/* a model id set before the choices (or by hand) stays shown as it is */}
                  {agent.model && !CLAUDE_MODELS.some((model) => model.value === agent.model) && <option value={agent.model}>{agent.model}</option>}
                  {CLAUDE_MODELS.map((model) => (
                    <option key={model.value} value={model.value}>
                      {model.label}
                    </option>
                  ))}
                </select>
              </>
            )}
            {agent.commander === "tnn" && (
              <>
                <label className="sr-only" htmlFor={`network-${agent.id}`}>
                  Network
                </label>
                <select
                  id={`network-${agent.id}`}
                  className="h-7 max-w-48 rounded-lg border bg-background px-2 text-sm"
                  value={agent.networkId ?? ""}
                  disabled={busy}
                  onChange={(event) => event.target.value && void changeAgent(agent.id, { networkId: event.target.value })}
                >
                  {!agent.networkId && <option value="">No network: pick one</option>}
                  <TnnOptions current={agent.networkId} />
                </select>
              </>
            )}
            {agent.commander === "lite" && (
              <>
                <label className="sr-only" htmlFor={`lite-network-${agent.id}`}>
                  Network
                </label>
                <select
                  id={`lite-network-${agent.id}`}
                  className="h-7 max-w-48 rounded-lg border bg-background px-2 text-sm"
                  value={agent.liteNetworkId ?? ""}
                  disabled={busy}
                  onChange={(event) => event.target.value && void changeAgent(agent.id, { liteNetworkId: event.target.value })}
                >
                  {!agent.liteNetworkId && <option value="">No network: pick one</option>}
                  <LiteOptions current={agent.liteNetworkId} />
                </select>
              </>
            )}
            <span className="text-muted-foreground">{agent.commander === "lite" ? `acts every second, written every ${agent.decisionIntervalS}s` : `every ${agent.decisionIntervalS}s`}</span>
            <div className="ml-auto flex gap-2">
              <Link href={`/agents/${agent.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                Live log
              </Link>
              <Link href={`/battles?agent=${agent.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                Battles
              </Link>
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
          <GeneralInstructions key={`${agent.id}:${agent.generalInstructions}`} agent={agent} busy={busy} />
          {agent.commander === "claude" && <Doctrine agent={agent} />}
        </CardContent>
      </Card>
    </li>
  );
}

const GeneralFormSchema = z.object({ generalInstructions: GeneralInstructionsSchema });

/**
 * The agent's general instructions: standing orders for every battle, read with each decision. Saving them
 * doesn't restart a battle under way (it reads them within seconds). Remounted (`key`) when the saved text
 * changes, so the form starts from it.
 */
function GeneralInstructions({ agent, busy }: { agent: PublicAgent; busy: boolean }) {
  const {
    register,
    handleSubmit,
    control,
    formState: { errors, isDirty },
  } = useForm({ resolver: zodResolver(GeneralFormSchema), defaultValues: { generalInstructions: agent.generalInstructions } });
  const draft = useWatch({ control, name: "generalInstructions" }) ?? "";
  const id = `general-${agent.id}`;
  const onSubmit = handleSubmit(async (values) => {
    await changeAgent(agent.id, values);
  });
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-1.5 border-t pt-3">
      <Label htmlFor={id}>General instructions</Label>
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        {agent.commander === "claude"
          ? "Standing orders for every battle, read with each decision. A chat instruction overrides them for the moment."
          : "Standing orders for every battle. Only a Claude commander reads them."}
      </p>
      <textarea
        id={id}
        rows={3}
        maxLength={GENERAL_INSTRUCTIONS_MAX_CHARS}
        placeholder="e.g. Prefer helicopters to move troops quickly in the field"
        aria-describedby={errors.generalInstructions ? `${id}-error` : `${id}-hint`}
        aria-invalid={errors.generalInstructions ? true : undefined}
        className="field-sizing-content max-h-[60vh] min-h-16 w-full resize-y rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30"
        data-testid="agent-general"
        {...register("generalInstructions")}
      />
      {errors.generalInstructions && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {errors.generalInstructions.message}
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" variant="outline" disabled={busy || !isDirty}>
          Save instructions
        </Button>
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {draft.length.toLocaleString("en")}/{GENERAL_INSTRUCTIONS_MAX_CHARS.toLocaleString("en")}
        </span>
      </div>
    </form>
  );
}

/**
 * #442: a Claude agent's doctrine, the part of its prompt that says how to fight (the battle's facts, the orders and the
 * answer's format are the app's). Each agent can keep its own, starting from the built-in one; it applies from the
 * agent's next decision, without a restart. One editor open at a time; its text loads when it opens.
 */
function Doctrine({ agent }: { agent: PublicAgent }) {
  const [editor] = useDeepSubject($agents, "doctrine");
  const open = editor?.agentId === agent.id;
  return (
    <div className="flex flex-col gap-1.5 border-t pt-3" data-testid="agent-doctrine">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-sm font-medium">Doctrine</span>
        <span className="text-xs text-muted-foreground">{agent.customDoctrine ? "its own" : "the built-in one"}</span>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="ml-auto"
          aria-expanded={open}
          onClick={() => (open ? closeDoctrine() : void openDoctrine(agent.id))}
        >
          {open ? "Close" : "Edit doctrine"}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        How it fights: the main part of its prompt (when to scout, what to buy, how to advance). The battle&apos;s facts, the
        orders it can give and its answer&apos;s format are added by the app. Instructions override it.
      </p>
      {open && editor.status === "loading" && <div className="h-40 animate-pulse rounded-lg bg-muted" aria-label="Loading" />}
      {open && editor.status === "error" && (
        <p className="text-sm text-destructive" role="alert">
          {editor.error}
        </p>
      )}
      {open && editor.status === "ready" && (
        <DoctrineForm key={`${agent.id}:${editor.saved ?? ""}`} agentId={agent.id} saved={editor.saved} saving={editor.saving} error={editor.error} />
      )}
    </div>
  );
}

const DoctrineFormSchema = z.object({ doctrine: DoctrineSchema });

/** Remounted (`key`) when the saved text changes, so the form starts from it. */
function DoctrineForm({ agentId, saved, saving, error }: { agentId: string; saved: string | null; saving: boolean; error: string | null }) {
  const {
    register,
    handleSubmit,
    control,
    formState: { errors, isDirty },
  } = useForm({ resolver: zodResolver(DoctrineFormSchema), defaultValues: { doctrine: saved ?? DOCTRINE } });
  const draft = useWatch({ control, name: "doctrine" }) ?? "";
  const id = `doctrine-${agentId}`;
  const onSubmit = handleSubmit(async (values) => {
    await saveDoctrine(agentId, values.doctrine);
  });
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-1.5">
      <Label htmlFor={id} className="sr-only">
        Doctrine
      </Label>
      <textarea
        id={id}
        rows={16}
        maxLength={DOCTRINE_MAX_CHARS}
        aria-describedby={errors.doctrine || error ? `${id}-error` : undefined}
        aria-invalid={errors.doctrine ? true : undefined}
        className="max-h-[70vh] min-h-48 w-full resize-y rounded-lg border border-input bg-transparent px-2.5 py-1.5 font-mono text-xs leading-relaxed outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive dark:bg-input/30"
        data-testid="agent-doctrine-text"
        {...register("doctrine")}
      />
      {(errors.doctrine || error) && (
        <p id={`${id}-error`} className="text-sm text-destructive" role="alert">
          {errors.doctrine?.message ?? error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" variant="outline" disabled={saving || !isDirty}>
          {saving ? "Saving…" : "Save doctrine"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={saving || saved === null}
          title="Forget its own doctrine: it fights by the built-in one, and follows the app's changes to it"
          onClick={() => void saveDoctrine(agentId, null)}
        >
          Back to the built-in one
        </Button>
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {draft.length.toLocaleString("en")}/{DOCTRINE_MAX_CHARS.toLocaleString("en")}
        </span>
      </div>
    </form>
  );
}
