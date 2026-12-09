"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, useWatch } from "react-hook-form";
import { useDeepSubject, useDeepSubjectSelector } from "subjecto/react";
import { formatDistanceToNow, parseISO } from "date-fns";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { TrainingChart } from "@/components/lab/training-chart";
import { NetworkDrawing } from "@/components/lab/network-drawing";
import { BridgeCard } from "@/components/lab/bridge-card";
import { DIFFICULTY_TEXT } from "@/components/lab/difficulty";
import { CoreList } from "@/components/lab/core-list";
import { CreateTrainingRequestSchema } from "@/schemas/api/tnn";
import {
  AI_DIFFICULTIES,
  MAX_GENERATIONS,
  NEW_TRAINING_DIFFICULTY,
  SERVER_GAME_S,
  TrainingConfigSchema,
  WHOLE_GAME_S,
  moreGenerationsFormSchema,
  type Exam,
  type PublicNetwork,
  type PublicTraining,
  type TrainingStatus,
} from "@/schemas/entities/tnn";
import { $lab } from "@/store/subjects";
import {
  keepNetwork,
  removeNetwork,
  removeTraining,
  resumeTraining,
  selectTraining,
  startLab,
  startTraining,
  stopLab,
  stopTraining,
} from "@/store/actions/lab";
import { clearRunNote, leaveTraining, maxCoresToUse, readLabCores, setCoresToUse, trainHere } from "@/store/actions/lab-run";
import type { LabRunState } from "@/store/types";

const selectClass = "h-8 w-full rounded-lg border bg-background px-2 text-sm";

const STATUS_TEXT: Record<TrainingStatus, string> = {
  queued: "Waiting for the trainer",
  running: "Training",
  stopping: "Stopping",
  stopped: "Stopped",
  finished: "Done",
  failed: "Failed",
};

/** A browser training no tab is playing (closed, or never started): it waits for one. */
const unplayed = (training: PublicTraining) =>
  training.runner === "browser" &&
  (training.status === "queued" || (training.status === "running" && (!training.leaseUntil || Date.parse(training.leaseUntil) <= Date.now())));

/** The badge's words: as the status, but a browser training says it waits for a browser rather than the trainer. */
export function statusText(training: PublicTraining): string {
  if (unplayed(training)) return "Waiting for a browser";
  return STATUS_TEXT[training.status];
}

export function TrainingStatusBadge({ status, label }: { status: TrainingStatus; label?: string }) {
  const tone =
    status === "running"
      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
      : status === "failed"
        ? "bg-destructive/15 text-destructive"
        : status === "queued" || status === "stopping"
          ? "bg-amber-500/15 text-amber-700 dark:text-amber-400"
          : "bg-muted text-muted-foreground";
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", tone)}>
      <span aria-hidden className={cn("size-1.5 rounded-full bg-current", status === "running" && !label && "animate-pulse")} />
      {label ?? STATUS_TEXT[status]}
    </span>
  );
}

const examText = (exam: Exam) =>
  `${exam.wins}/${exam.games} won, ${exam.losses} lost, lead ${exam.lead >= 0 ? "+" : ""}${Math.round(exam.lead)}, fitness ${exam.fitness.toFixed(2)}`;

/**
 * /lab: train tiny nets on Armata's simulation (this browser plays the games in Web Workers, or the server's
 * trainer process does), watch each training's chart grow, keep its best network, and hand it to an agent on
 * the Agents page.
 */
export function LabView() {
  const router = useRouter();
  const [trainings] = useDeepSubject($lab, "trainings");
  const [status] = useDeepSubject($lab, "status");
  const [error] = useDeepSubject($lab, "error");
  const [selectedId] = useDeepSubject($lab, "selectedId");
  const selected = trainings.find((training) => training.id === selectedId) ?? null;

  useEffect(() => {
    readLabCores();
    void startLab({ navigate: (href) => router.replace(href) });
    return () => stopLab();
  }, [router]);

  return (
    <section className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Lab</h1>
          <p className="max-w-3xl text-muted-foreground">
            Tiny neural networks that command an Armata side, trained by evolution on the game&apos;s own simulation against its
            built-in AI. Keep the best one, then give it to an AI on{" "}
            <Link href="/agents" className="underline">
              Agents
            </Link>{" "}
            to play online.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {/* its own page (#416): a battle drawn as it plays doesn't move this one about */}
          <Link
            href="/lab/watch"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            Watch a game
          </Link>
          {/* #469: West's networks trained in the browser (#733: /training) */}
          <Link
            href="/training"
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            Training
          </Link>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      {/* on a phone: the list, the training shown, the networks, then the form; side by side from lg */}
      <div className="flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className="contents lg:flex lg:flex-col lg:gap-6">
          <Card className="order-1">
            <CardHeader>
              <CardTitle>Trainings</CardTitle>
              <CardDescription>
                Each one plays in a browser (yours: one Web Worker per core) or on the server (<code>npm run trainer</code>, one at a
                time).
              </CardDescription>
            </CardHeader>
            <CardContent>
              {status === "loading" && trainings.length === 0 && <div className="h-16 animate-pulse rounded-lg bg-muted" aria-label="Loading" />}
              {status === "ready" && trainings.length === 0 && <p className="text-sm text-muted-foreground">None yet: start one below.</p>}
              <ul className="flex flex-col gap-1" data-testid="training-list">
                {trainings.map((training) => (
                  <li key={training.id}>
                    <button
                      type="button"
                      aria-current={training.id === selectedId ? "true" : undefined}
                      onClick={() => selectTraining(training.id)}
                      className={cn(
                        "flex w-full flex-col gap-0.5 rounded-lg px-2 py-1.5 text-left text-sm",
                        training.id === selectedId ? "bg-muted" : "hover:bg-muted/60",
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <span className="truncate font-medium">{training.name}</span>
                        <span className="ml-auto">
                          <TrainingStatusBadge status={training.status} label={unplayed(training) ? statusText(training) : undefined} />
                        </span>
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {training.runner === "browser" ? "browser" : "server"} · gen {training.generation}/{training.config.generations}
                        {training.best && ` · best ${training.best.exam.wins}/${training.best.exam.games} won (gen ${training.best.gen})`}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
          <div className="order-4">
            <NewTrainingForm />
          </div>
          <div className="order-5">
            <BridgeCard />
          </div>
        </div>

        <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-6">
          <div className="order-2 min-w-0">{selected ? <TrainingDetail training={selected} /> : <HowItWorks />}</div>
          <div className="order-3 min-w-0">
            <NetworksCard />
          </div>
        </div>
      </div>

    </section>
  );
}

function HowItWorks() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>How a network learns</CardTitle>
      </CardHeader>
      <CardContent>
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm">
          <li>
            The network reads 25 numbers about its side (credits, units, the score, and for each of the three objectives nearest its
            entry: who holds it, who is near) and answers 12: how much of the army each objective gets, attack-move or move, spend or
            save, and what to buy.
          </li>
          <li>
            Each generation tries a few variations of it (small random nudges, each one way and the opposite) in whole battles against
            the built-in AI, on the simulation. The better ones pull the network their way.
          </li>
          <li>After each generation it sits an exam on fixed maps; the best exam so far is the network you can keep.</li>
          <li>
            A game is cut at the battle time you set and judged as it stands: the score lead, objectives held, and ±3 for a win or a loss.
          </li>
        </ol>
      </CardContent>
    </Card>
  );
}

function TrainingDetail({ training }: { training: PublicTraining }) {
  const [busyIds] = useDeepSubject($lab, "busyIds");
  const [networks] = useDeepSubject($lab, "networks");
  const busy = busyIds.includes(training.id);
  const [name, setName] = useState("");
  const kept = networks.filter((network) => training.networkIds.includes(network.id));
  const from = networks.find((network) => network.id === training.fromNetworkId);
  const { config, progress } = training;
  // the run's identity and phase only: its cores' progress (several times a second) re-renders RunPanel alone
  const run = useDeepSubjectSelector($lab, "run", runSummary, sameRunSummary);
  const [coresToUse] = useDeepSubject($lab, "coresToUse");
  const [serverTraining] = useDeepSubject($lab, "serverTraining");
  const canStop = training.status === "queued" || training.status === "running";
  const canResume = training.status === "stopped" || training.status === "finished" || training.status === "failed";
  const here = run?.trainingId === training.id && run.phase !== "ended" ? run : null;
  const playingElsewhere = Boolean(run && run.phase !== "ended" && !here);
  const waiting = unplayed(training);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <span className="truncate">{training.name}</span>
          <TrainingStatusBadge status={training.status} label={waiting ? statusText(training) : undefined} />
        </CardTitle>
        <CardDescription>
          {training.runner === "browser" ? "Played in a browser" : "Played on the server"} ·{" "}
          {config.hidden ? `${config.hidden} hidden units` : "no hidden layer"} · {config.pop} variations × {config.maps} map
          {config.maps > 1 ? "s" : ""} a generation · exam on {config.examMaps.length} · against the {config.difficulty} AI · games of up to{" "}
          {config.maxS}s, deciding every{" "}
          {config.decideEveryS}s{training.runner === "server" && ` · ${config.parallel} at once`}
          {from && ` · from “${from.name}”`}
          {training.createdAt && ` · started ${formatDistanceToNow(parseISO(training.createdAt), { addSuffix: true })}`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {training.error && (
          <p role="alert" className="text-destructive">
            {training.error}
          </p>
        )}
        {progress && (training.status === "running" || training.status === "stopping") && (
          <div className="flex flex-col gap-1">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>
                Generation {progress.gen} of {config.generations}: game {Math.min(progress.played + 1, progress.games)} of {progress.games}
              </span>
              {progress.last && (
                <span>
                  last: map {progress.last.seed}, {progress.last.us}–{progress.last.them}
                  {progress.last.result ? ` (${progress.last.result})` : ""} in {progress.last.seconds}s
                </span>
              )}
            </div>
            <div
              role="progressbar"
              aria-label="Games played this generation"
              aria-valuemin={0}
              aria-valuemax={progress.games}
              aria-valuenow={progress.played}
              className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
            >
              <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${(100 * progress.played) / Math.max(1, progress.games)}%` }} />
            </div>
          </div>
        )}
        {training.status === "queued" && training.runner === "server" && (
          <p className="text-muted-foreground">
            {serverTraining ? (
              <>
                Waiting for the trainer. Is <code>npm run trainer</code> running?
              </>
            ) : (
              "This server doesn't play trainings (#456): stop it, then carry it on in this browser."
            )}
          </p>
        )}
        {run?.trainingId === training.id && <RunPanel />}
        {training.runner === "browser" && !here && training.status === "running" && !waiting && (
          <p className="text-muted-foreground">Another browser tab is training it.</p>
        )}
        {training.runner === "browser" && !here && waiting && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed p-3">
            <p className="min-w-0 flex-1 text-muted-foreground">
              {training.status === "running"
                ? "The tab that trained it is gone: carry it on here, from its last generation."
                : `It waits for a browser: this one can play its games, ${coresToUse || 1} at once (a core each).`}
            </p>
            <CoresPicker id={`cores-${training.id}`} />
            <Button size="sm" disabled={busy || playingElsewhere} onClick={() => void trainHere(training.id)}>
              Train in this browser
            </Button>
          </div>
        )}
        <p>
          {training.best ? (
            <>
              <span className="font-medium">Best so far</span>: generation {training.best.gen}, {examText(training.best.exam)}.
            </>
          ) : (
            <span className="text-muted-foreground">No generation finished yet.</span>
          )}
        </p>

        <TrainingChart history={training.history} />

        <div className="flex flex-wrap items-end gap-2">
          {canStop && (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void stopTraining(training.id)}>
              Stop
            </Button>
          )}
          {canResume && training.generation < MAX_GENERATIONS && (
            <MoreGenerations training={training} busy={busy} playingElsewhere={playingElsewhere} />
          )}
          {training.generation > 0 && (
            <form
              className="flex items-end gap-2"
              onSubmit={async (event) => {
                event.preventDefault();
                if (name.trim() && (await keepNetwork(training.id, name.trim()))) setName("");
              }}
            >
              <div className="flex flex-col gap-1">
                <Label htmlFor={`keep-${training.id}`} className="text-xs">
                  Keep the best network as
                </Label>
                <Input
                  id={`keep-${training.id}`}
                  value={name}
                  maxLength={80}
                  placeholder={`${training.name} gen ${training.best?.gen ?? training.generation}`}
                  onChange={(event) => setName(event.target.value)}
                  className="h-7 w-52"
                />
              </div>
              <Button type="submit" size="sm" disabled={busy || !name.trim()}>
                Keep
              </Button>
            </form>
          )}
          {training.status !== "running" && training.status !== "stopping" && (
            <Button
              variant="destructive"
              size="sm"
              className="ml-auto"
              disabled={busy}
              onClick={() => {
                if (window.confirm(`Delete the training “${training.name}”? Networks kept from it stay.`)) void removeTraining(training.id);
              }}
            >
              Delete
            </Button>
          )}
        </div>
        {kept.length > 0 && <p className="text-xs text-muted-foreground">Kept from it: {kept.map((network) => network.name).join(", ")}.</p>}
      </CardContent>
    </Card>
  );
}

/** The parts of this tab's run that the training's card and the form show (not its cores' progress). */
function runSummary(run: LabRunState | null): { trainingId: string; phase: LabRunState["phase"] } | null {
  return run ? { trainingId: run.trainingId, phase: run.phase } : null;
}
const sameRunSummary = (a: ReturnType<typeof runSummary>, b: ReturnType<typeof runSummary>) =>
  a === b || (a !== null && b !== null && a.trainingId === b.trainingId && a.phase === b.phase);

/** This tab playing the training: its workers, the engine's build, games played; leave it to another time. */
function RunPanel() {
  const [current] = useDeepSubject($lab, "run");
  if (!current) return null;
  const run = current;
  const phase =
    run.phase === "starting"
      ? "Loading Armata's engine…"
      : run.phase === "playing"
        ? `Training in this browser: ${run.workers} game${run.workers > 1 ? "s" : ""} at once`
        : run.phase === "stopping"
          ? "Stopping after the games under way…"
          : run.message;
  return (
    <div
      role="status"
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-lg border p-3",
        run.failed ? "border-destructive/50 text-destructive" : run.phase === "ended" ? "" : "border-emerald-500/40",
      )}
    >
      <div className="flex min-w-[min(100%,16rem)] flex-1 flex-col gap-0.5">
        <span className="font-medium">{phase}</span>
        {run.phase !== "ended" && (
          <span className="text-xs text-muted-foreground">
            {run.games} game{run.games === 1 ? "" : "s"} played here
            {run.lastGameS !== null && ` · the last took ${run.lastGameS}s`}
            {run.engine && ` · engine ${run.engine}`}
            {" · keep this tab open (other pages of the app are fine)"}
          </span>
        )}
      </div>
      {(run.phase === "starting" || run.phase === "playing") && <CoresPicker id={`cores-run-${run.trainingId}`} />}
      {run.phase === "starting" || run.phase === "playing" ? (
        <Button variant="outline" size="sm" onClick={() => leaveTraining()}>
          Leave
        </Button>
      ) : run.phase === "ended" ? (
        <Button variant="ghost" size="sm" onClick={() => clearRunNote()}>
          Dismiss
        </Button>
      ) : null}
      {run.phase !== "ended" && <CoreList lanes={run.lanes} />}
    </div>
  );
}

/**
 * The cores this tab trains on (#412): a game each, so the fewer, the more the computer keeps for this page and the
 * rest. Remembered by this browser; a training under way follows at once (games under way finish first).
 */
/** Carries a stopped or finished training on, as many generations more as asked (10 by default). */
function MoreGenerations({ training, busy, playingElsewhere }: { training: PublicTraining; busy: boolean; playingElsewhere: boolean }) {
  const schema = useMemo(() => moreGenerationsFormSchema(training.generation), [training.generation]);
  // #456: where the server doesn't play trainings (production), a server one carries on in a browser only
  const [serverTraining] = useDeepSubject($lab, "serverTraining");
  const onTheServer = training.runner === "server" && serverTraining;
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: { generations: Math.min(10, MAX_GENERATIONS - training.generation) },
  });
  const id = `more-${training.id}`;
  const onServer = handleSubmit(async ({ generations }) => {
    await resumeTraining(training.id, generations);
  });
  const inBrowser = handleSubmit(async ({ generations }) => {
    if (await resumeTraining(training.id, generations, "browser")) void trainHere(training.id);
  });
  return (
    <form className="flex flex-wrap items-end gap-2" noValidate onSubmit={onTheServer ? onServer : inBrowser}>
      <div className="flex flex-col gap-1">
        <Label htmlFor={id} className="text-xs">
          More generations
        </Label>
        <Input
          id={id}
          inputMode="numeric"
          className="h-7 w-20"
          aria-invalid={errors.generations ? true : undefined}
          aria-describedby={errors.generations ? `${id}-error` : undefined}
          {...register("generations")}
        />
      </div>
      {onTheServer && (
        <Button type="submit" variant="outline" size="sm" disabled={busy}>
          Train on the server
        </Button>
      )}
      <Button
        type={onTheServer ? "button" : "submit"}
        variant="outline"
        size="sm"
        disabled={busy || playingElsewhere}
        onClick={onTheServer ? () => void inBrowser() : undefined}
      >
        Train in this browser
      </Button>
      {errors.generations && (
        <p id={`${id}-error`} className="basis-full text-xs text-destructive">
          {errors.generations.message}
        </p>
      )}
    </form>
  );
}

function CoresPicker({ id }: { id: string }) {
  const [cores] = useDeepSubject($lab, "cores");
  const [coresToUse] = useDeepSubject($lab, "coresToUse");
  if (!cores) return null;
  const max = maxCoresToUse(cores);
  return (
    <div className="flex items-center gap-2">
      <Label htmlFor={id} className="whitespace-nowrap text-xs">
        Cores to use
      </Label>
      <select
        id={id}
        className={cn(selectClass, "h-7 w-auto")}
        value={coresToUse}
        aria-describedby={`${id}-hint`}
        onChange={(event) => setCoresToUse(Number(event.target.value))}
      >
        {Array.from({ length: max }, (_, index) => index + 1).map((count) => (
          <option key={count} value={count}>
            {count}
          </option>
        ))}
      </select>
      <span id={`${id}-hint`} className="text-xs text-muted-foreground">
        of {cores}
        {coresToUse >= cores ? ": all of them, this page may stutter" : ""}
      </span>
    </div>
  );
}

function NewTrainingForm() {
  const [creating] = useDeepSubject($lab, "creating");
  const [serverTraining] = useDeepSubject($lab, "serverTraining");
  const [formError] = useDeepSubject($lab, "formError");
  const [networks] = useDeepSubject($lab, "networks");
  const [cores] = useDeepSubject($lab, "cores");
  const run = useDeepSubjectSelector($lab, "run", runSummary, sameRunSummary);
  // red at the game's default level: the trainings before #413 played the easy AI (a new room's)
  const defaults = TrainingConfigSchema.parse({ difficulty: NEW_TRAINING_DIFFICULTY });
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    getValues,
    control,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(CreateTrainingRequestSchema),
    defaultValues: { name: "", config: defaults, fromNetworkId: null as string | null, runner: "browser" as "browser" | "server" },
  });
  const runner = useWatch({ control, name: "runner" });
  const busyHere = Boolean(run && run.phase !== "ended");

  // whole battles in a browser; on the server, short ones (each decision replays the battle there). Only while the
  // field holds one of these two: a length typed by hand stays.
  useEffect(() => {
    if (![WHOLE_GAME_S, SERVER_GAME_S].includes(Number(getValues("config.maxS")))) return;
    setValue("config.maxS", runner === "browser" ? WHOLE_GAME_S : SERVER_GAME_S);
  }, [runner, setValue, getValues]);

  const onSubmit = handleSubmit(async (values) => {
    const id = await startTraining(values);
    if (!id) return;
    reset({ ...values, name: "" });
    if (values.runner === "browser" && !busyHere) void trainHere(id);
  });

  const seeds = (value: unknown) =>
    typeof value === "string"
      ? value
          .split(/[\s,]+/)
          .map((part) => part.trim())
          .filter(Boolean)
      : value;
  const configErrors = errors.config ?? {};
  const number = (id: keyof typeof defaults, label: string, step?: string) => {
    const message = (configErrors as Record<string, { message?: string } | undefined>)[id]?.message;
    return (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`training-${id}`}>{label}</Label>
        <Input
          id={`training-${id}`}
          type="number"
          step={step}
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? `training-${id}-error` : undefined}
          {...register(`config.${id}` as const)}
        />
        {message && (
          <p id={`training-${id}-error`} className="text-xs text-destructive">
            {message}
          </p>
        )}
      </div>
    );
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>New training</CardTitle>
        <CardDescription>
          {runner === "browser"
            ? `In this browser a whole battle (up to ~31 min of game) takes up to ~2 min of a core, a game a core${cores ? `; this computer has ${cores}` : ""}. Keep the tab open while it trains.`
            : "On the server every decision replays the battle from its start: a 300 s game takes a minute or two, a whole battle over an hour."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="training-name">Name</Label>
            <Input
              id="training-name"
              autoComplete="off"
              placeholder="Scout"
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={errors.name ? "training-name-error" : undefined}
              {...register("name")}
            />
            {errors.name && (
              <p id="training-name-error" className="text-xs text-destructive">
                {errors.name.message}
              </p>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="training-runner">Where it plays</Label>
            {/* #456: where the server doesn't play trainings (production), on this computer only */}
            <select id="training-runner" className={selectClass} {...register("runner")}>
              <option value="browser">This browser (Armata&apos;s engine in Web Workers)</option>
              {serverTraining && <option value="server">The server (npm run trainer)</option>}
            </select>
            {!serverTraining && (
              <p className="text-xs text-muted-foreground">Trainings play on your computer here: this server doesn&apos;t play them.</p>
            )}
            {runner === "browser" && <CoresPicker id="training-cores" />}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="training-from">Start from</Label>
            <select id="training-from" className={selectClass} {...register("fromNetworkId", { setValueAs: (value: string) => value || null })}>
              <option value="">Scratch (small random weights)</option>
              {networks.map((network) => (
                <option key={network.id} value={network.id}>
                  {network.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="training-difficulty">Red&apos;s difficulty</Label>
            <select id="training-difficulty" className={selectClass} aria-describedby="training-difficulty-hint" {...register("config.difficulty")}>
              {AI_DIFFICULTIES.map((level) => (
                <option key={level} value={level}>
                  {DIFFICULTY_TEXT[level]}
                </option>
              ))}
            </select>
            <p id="training-difficulty-hint" className="text-xs text-muted-foreground">
              The built-in AI it plays against. Easy holds its fire 20 s and never uses smoke, dodges or falls back; medium is the
              game&apos;s default.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {number("generations", "Generations")}
            {number("hidden", "Hidden units")}
            {number("pop", "Variations")}
            {number("maps", "Maps each")}
            {number("maxS", "Longest game (s)")}
            {number("decideEveryS", "Decide every (s)")}
          </div>
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">More settings</summary>
            <div className="mt-3 grid grid-cols-2 gap-3">
              {number("sigma", "Nudge size", "0.01")}
              {number("lr", "Step", "0.01")}
              {runner === "server" && number("parallel", "Games at once")}
              {number("seed", "Dice seed")}
              <div className="col-span-2 flex flex-col gap-1.5">
                <Label htmlFor="training-pool">Training maps (seeds)</Label>
                <Input id="training-pool" {...register("config.mapPool", { setValueAs: seeds })} />
              </div>
              <div className="col-span-2 flex flex-col gap-1.5">
                <Label htmlFor="training-exam">Exam maps (seeds)</Label>
                <Input id="training-exam" {...register("config.examMaps", { setValueAs: seeds })} />
              </div>
              {(configErrors.mapPool || configErrors.examMaps) && (
                <p className="col-span-2 text-xs text-destructive">
                  {configErrors.mapPool?.message ?? configErrors.examMaps?.message ?? "Seeds are whole numbers, separated by commas"}
                </p>
              )}
            </div>
          </details>
          {formError && (
            <p role="alert" className="text-sm text-destructive">
              {formError}
            </p>
          )}
          <Button type="submit" disabled={creating} className="self-start">
            {creating ? "Starting…" : "Start training"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function NetworksCard() {
  const [networks] = useDeepSubject($lab, "networks");
  return (
    <Card>
      <CardHeader>
        <CardTitle>Kept networks</CardTitle>
        <CardDescription>
          Give one to an AI on{" "}
          <Link href="/agents" className="underline">
            Agents
          </Link>{" "}
          (commander: Tiny net) and watch it play on{" "}
          <Link href="/play" className="underline">
            Play
          </Link>
          .
        </CardDescription>
      </CardHeader>
      <CardContent>
        {networks.length === 0 && <p className="text-sm text-muted-foreground">None kept yet.</p>}
        <ul className="flex flex-col gap-3" data-testid="network-list">
          {networks.map((network) => (
            <NetworkRow key={network.id} network={network} />
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function NetworkRow({ network }: { network: PublicNetwork }) {
  const [busyIds] = useDeepSubject($lab, "busyIds");
  const busy = busyIds.includes(network.id);
  return (
    <li className="rounded-lg border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{network.name}</span>
        <span className="text-xs text-muted-foreground">
          {network.hidden ? `${network.hidden} hidden` : "no hidden layer"}
          {network.generation != null && ` · gen ${network.generation}`}
          {network.exam && ` · ${examText(network.exam)}`}
        </span>
        <Button
          variant="ghost"
          size="sm"
          className="ml-auto"
          disabled={busy}
          onClick={() => {
            if (window.confirm(`Delete the network “${network.name}”? AIs playing it lose it.`)) void removeNetwork(network.id);
          }}
        >
          Delete
        </Button>
      </div>
      <details className="mt-2">
        <summary className="cursor-pointer text-xs text-muted-foreground">Its weights</summary>
        <div className="mt-2">
          <NetworkDrawing hidden={network.hidden} weights={network.weights} version={network.inputVersion} />
        </div>
      </details>
    </li>
  );
}

