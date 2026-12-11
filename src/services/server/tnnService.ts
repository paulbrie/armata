import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { tnnNetworks, tnnTrainings, users, type TnnNetworkRow, type TnnTrainingRow } from "@/lib/db/schema";
import { withAuditLog } from "@/lib/audit";
import { env } from "@/lib/env";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import type { SessionClaims } from "@/schemas/common/auth";
import {
  CreateTrainingInputSchema,
  EsStateSchema,
  ExamSchema,
  ExposedNetworkSchema,
  ExposeNetworkInputSchema,
  GenerationLineSchema,
  MAX_GENERATIONS,
  PublicNetworkSchema,
  PublicTrainingSchema,
  RenameNetworkInputSchema,
  TrainingActionSchema,
  TrainingConfigSchema,
  TrainingProgressSchema,
  TrainingReportSchema,
  type CreateTrainingInput,
  type ExposedNetwork,
  type ExposeNetworkInput,
  type GenerationLine,
  type NetworkFile,
  type PublicNetwork,
  type PublicTraining,
  type RenameNetworkInput,
  type TrainingAction,
  type TrainingProgress,
  type TrainingReport,
  type TrainingRun,
  type TrainingStatus,
} from "@/schemas/entities/tnn";
import type { EsState } from "@/lib/armata/tnn/es";
import { INPUT_VERSION, NETWORK_VERSIONS, sameFamily, TRAINABLE_VERSIONS } from "@/lib/armata/tnn/features";
import { shapeOf, tweakWeights } from "@/lib/armata/tnn/commander";
import { dice, weightCount } from "@/lib/armata/tnn/net";
import { networkFile } from "@/lib/armata/tnn/network-file";

/**
 * Tiny-net trainings and the networks kept from them. People create, stop, resume and delete trainings and
 * keep networks (owners their own, admins all); the trainer (`npm run trainer`) claims queued server trainings
 * and writes their progress, and a lab page claims browser trainings (its owner's, under a lease) and reports
 * theirs through the API.
 */

type Viewer = Pick<SessionClaims, "sub" | "role">;

const trainingsOf = (viewer: Viewer) => (viewer.role === "admin" ? undefined : eq(tnnTrainings.ownerId, viewer.sub));
const networksOf = (viewer: Viewer) => (viewer.role === "admin" ? undefined : eq(tnnNetworks.ownerId, viewer.sub));

const stateOf = (row: TnnTrainingRow) => (row.state ?? null) as EsState | null;

/** How long a browser tab holds a training without a word from it (its reports renew it every few seconds). */
export const LEASE_MS = 120_000;

/** A tab holds it (a browser training whose lease runs). */
const leaseHeld = (row: TnnTrainingRow, now = new Date()) => Boolean(row.leaseId && row.leaseUntil && row.leaseUntil > now);
const leaseEnd = () => new Date(Date.now() + LEASE_MS);

export function toPublicTraining(row: TnnTrainingRow, networkIds: string[] = []): PublicTraining {
  const state = stateOf(row);
  return PublicTrainingSchema.parse({
    id: row.id,
    name: row.name,
    status: row.status,
    runner: row.runner,
    leaseUntil: row.leaseUntil?.toISOString() ?? null,
    config: TrainingConfigSchema.parse(row.config),
    fromNetworkId: row.fromNetworkId,
    generation: state?.gen ?? 0,
    best: state?.best ? { gen: state.best.gen, exam: state.best.exam } : null,
    history: row.history,
    progress: row.progress ?? null,
    error: row.error,
    networkIds,
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt.toISOString(),
  });
}

export function toPublicNetwork(row: TnnNetworkRow): PublicNetwork {
  return PublicNetworkSchema.parse({
    id: row.id,
    name: row.name,
    hidden: row.hidden,
    inputVersion: row.inputVersion,
    weights: row.weights,
    trainingId: row.trainingId,
    generation: row.generation,
    exam: row.exam ? ExamSchema.parse(row.exam) : null,
    exposedAt: row.exposedAt?.toISOString() ?? null,
    named: row.ownerNamed,
    createdAt: row.createdAt.toISOString(),
  });
}

async function keptFrom(trainingIds: string[]): Promise<Map<string, string[]>> {
  const kept = new Map<string, string[]>();
  if (!trainingIds.length) return kept;
  const rows = await db
    .select({ id: tnnNetworks.id, trainingId: tnnNetworks.trainingId })
    .from(tnnNetworks)
    .where(inArray(tnnNetworks.trainingId, trainingIds))
    .orderBy(asc(tnnNetworks.createdAt));
  for (const row of rows) kept.set(row.trainingId!, [...(kept.get(row.trainingId!) ?? []), row.id]);
  return kept;
}

// --- trainings ------------------------------------------------------------------------------------

/**
 * A browser training asked to stop whose tab then went (its lease ran out) never hears it, and would stay
 * "stopping" for good (not resumable, not deletable): it is stopped, settled on every read (#413).
 */
async function settleAbandonedStops(where: SQL | undefined): Promise<void> {
  const now = new Date();
  await db
    .update(tnnTrainings)
    .set({ status: "stopped", progress: null, finishedAt: now, leaseId: null, leaseUntil: null })
    .where(
      and(
        eq(tnnTrainings.status, "stopping"),
        eq(tnnTrainings.runner, "browser"),
        or(isNull(tnnTrainings.leaseUntil), lt(tnnTrainings.leaseUntil, now)),
        where,
      ),
    );
}

export async function listTrainings(viewer: Viewer): Promise<PublicTraining[]> {
  await settleAbandonedStops(trainingsOf(viewer));
  const rows = await db.select().from(tnnTrainings).where(trainingsOf(viewer)).orderBy(desc(tnnTrainings.createdAt));
  const kept = await keptFrom(rows.map((row) => row.id));
  return rows.map((row) => toPublicTraining(row, kept.get(row.id)));
}

async function getTrainingRow(viewer: Viewer, id: string): Promise<TnnTrainingRow> {
  await settleAbandonedStops(and(eq(tnnTrainings.id, id), trainingsOf(viewer)));
  const [row] = await db
    .select()
    .from(tnnTrainings)
    .where(and(eq(tnnTrainings.id, id), trainingsOf(viewer)))
    .limit(1);
  if (!row) throw new NotFoundError("Training not found");
  return row;
}

export async function getTraining(viewer: Viewer, id: string): Promise<PublicTraining> {
  const row = await getTrainingRow(viewer, id);
  return toPublicTraining(row, (await keptFrom([row.id])).get(row.id));
}

async function getNetworkRowFor(viewer: Viewer, id: string): Promise<TnnNetworkRow> {
  const [row] = await db
    .select()
    .from(tnnNetworks)
    .where(and(eq(tnnNetworks.id, id), networksOf(viewer)))
    .limit(1);
  if (!row) throw new NotFoundError("Network not found");
  return row;
}

/** #456: whether trainings may be played on this server (`npm run trainer`); off in production. */
export const serverTraining = (): boolean => env.SERVER_TRAINING === "on";

const SERVER_TRAINING_OFF = "Trainings are played in your browser here (on your computer), not on the server";

export const createTraining = withAuditLog(
  "tnn.training.create",
  async (viewer: Viewer, input: CreateTrainingInput): Promise<PublicTraining> => {
    const parsed = CreateTrainingInputSchema.parse(input);
    const { name, config, fromNetworkId } = parsed;
    const runner = parsed.runner ?? (serverTraining() ? "server" : "browser");
    if (runner === "server" && !serverTraining()) throw new ValidationError(SERVER_TRAINING_OFF, [{ path: "runner", message: SERVER_TRAINING_OFF }]);
    // a version its networks play as: one this code plays, with the current outputs (the weights are widened to them)
    if (config.version !== undefined && !TRAINABLE_VERSIONS.includes(config.version)) {
      const message = `Version ${config.version} can't be trained: ${TRAINABLE_VERSIONS.join(", ")}`;
      throw new ValidationError(message, [{ path: "config.version", message }]);
    }
    // a rival (#416): a duel is played in a browser tab only, against a kept network of the person's
    if (config.rival) {
      if (runner !== "browser") {
        const message = "Duels against a rival are played in a browser tab: pick the browser";
        throw new ValidationError(message, [{ path: "runner", message }]);
      }
      const rival = await getNetworkRowFor(viewer, config.rival);
      if (!NETWORK_VERSIONS.includes(rival.inputVersion)) {
        const message = "The rival was trained on other inputs: it can't play any more";
        throw new ValidationError(message, [{ path: "config.rival", message }]);
      }
    }
    if (fromNetworkId) {
      const from = await getNetworkRowFor(viewer, fromNetworkId);
      // an older version plays the same inputs: its weights seed the new training (read the current way)
      if (!NETWORK_VERSIONS.includes(from.inputVersion)) {
        throw new ValidationError("That network was trained on other inputs: start from scratch", [
          { path: "fromNetworkId", message: "Trained on other inputs" },
        ]);
      }
      // its outputs must mean what the training's do (1–4 the army's shares, 5 the playbook's knobs)
      if (!sameFamily(from.inputVersion, config.version ?? INPUT_VERSION)) {
        const message = `That network is of version ${from.inputVersion}: its outputs mean other things than version ${config.version ?? INPUT_VERSION}'s`;
        throw new ValidationError(message, [{ path: "config.version", message }]);
      }
      config.hidden = from.hidden;
    }
    const [row] = await db
      .insert(tnnTrainings)
      .values({ ownerId: viewer.sub, name, config, fromNetworkId: fromNetworkId ?? null, runner })
      .returning();
    return toPublicTraining(row);
  },
  { describe: ([viewer], training) => ({ userId: viewer.sub, trainingId: training?.id }) },
);

const STOPPABLE: TrainingStatus[] = ["queued", "running"];
const RESUMABLE: TrainingStatus[] = ["stopped", "finished", "failed"];

/** stop, resume, or keep its best network. Answers the training, and the kept network for `keep`. */
export const trainingAction = withAuditLog(
  "tnn.training.action",
  async (viewer: Viewer, id: string, input: TrainingAction): Promise<{ training: PublicTraining; network: PublicNetwork | null }> => {
    const action = TrainingActionSchema.parse(input);
    const row = await getTrainingRow(viewer, id);
    let network: PublicNetwork | null = null;
    if (action.action === "stop") {
      if (!STOPPABLE.includes(row.status)) throw new ConflictError(`The training is ${row.status}`);
      // a queued one stops at once, and so does a browser one no tab is playing; a running one after the game
      // under way (the trainer, or the tab, sees "stopping")
      const status: TrainingStatus = row.status === "queued" || (row.runner === "browser" && !leaseHeld(row)) ? "stopped" : "stopping";
      await db
        .update(tnnTrainings)
        .set({ status, ...(status === "stopped" ? { finishedAt: new Date(), progress: null } : {}) })
        .where(and(eq(tnnTrainings.id, id), eq(tnnTrainings.status, row.status)));
    } else if (action.action === "resume") {
      if (!RESUMABLE.includes(row.status)) throw new ConflictError(`The training is ${row.status}`);
      if ((action.runner ?? row.runner) === "server" && !serverTraining()) {
        throw new ValidationError(`${SERVER_TRAINING_OFF}: carry it on in this browser`, [{ path: "runner", message: SERVER_TRAINING_OFF }]);
      }
      const config = TrainingConfigSchema.parse(row.config);
      const gen = stateOf(row)?.gen ?? 0;
      // more generations: n more than it has played, or (without n) carry on to its limit, or 10 more past it
      if (gen >= MAX_GENERATIONS) throw new ConflictError(`The training has played its ${MAX_GENERATIONS} generations`);
      if (action.generations && gen + action.generations > MAX_GENERATIONS) {
        const message = `At most ${MAX_GENERATIONS - gen} more (${MAX_GENERATIONS} generations all told)`;
        throw new ValidationError(message, [{ path: "generations", message }]);
      }
      config.generations = action.generations ? gen + action.generations : Math.min(MAX_GENERATIONS, Math.max(config.generations, gen + 10));
      await db
        .update(tnnTrainings)
        .set({ status: "queued", config, error: null, finishedAt: null, runner: action.runner ?? row.runner })
        .where(eq(tnnTrainings.id, id));
    } else {
      const state = stateOf(row);
      const best = state?.best ?? (state ? { w: state.w, exam: null, gen: state.gen } : null);
      if (!best) throw new ConflictError("The training has no network yet: let it play a generation");
      const config = TrainingConfigSchema.parse(row.config);
      const [kept] = await db
        .insert(tnnNetworks)
        .values({
          ownerId: row.ownerId,
          name: action.name,
          hidden: config.hidden,
          inputVersion: config.version ?? INPUT_VERSION,
          weights: best.w,
          trainingId: row.id,
          generation: best.gen,
          exam: best.exam,
        })
        .returning();
      network = toPublicNetwork(kept);
    }
    return { training: await getTraining(viewer, id), network };
  },
  { describe: ([viewer, id, input], result) => ({ userId: viewer.sub, trainingId: id, action: input.action, networkId: result?.network?.id }) },
);

export const deleteTraining = withAuditLog(
  "tnn.training.delete",
  async (viewer: Viewer, id: string): Promise<void> => {
    const row = await getTrainingRow(viewer, id);
    if (row.status === "running" || row.status === "stopping") throw new ConflictError("Stop the training first");
    await db.delete(tnnTrainings).where(eq(tnnTrainings.id, id));
  },
  { describe: ([viewer, id]) => ({ userId: viewer.sub, trainingId: id }) },
);

// --- networks -------------------------------------------------------------------------------------

export async function listNetworks(viewer: Viewer): Promise<PublicNetwork[]> {
  const rows = await db.select().from(tnnNetworks).where(networksOf(viewer)).orderBy(desc(tnnNetworks.createdAt));
  return rows.map(toPublicNetwork);
}

/**
 * A kept network copied with some outputs' biases nudged (#416, the bridge's `derive`): a what-if that tested
 * well becomes a network to train from. Its exam is unknown (null); its training and generation are the source's.
 */
export const deriveNetwork = withAuditLog(
  "tnn.network.derive",
  async (viewer: Viewer, input: { networkId: string; name: string; tweak: Record<string, number> }): Promise<PublicNetwork> => {
    const source = await getNetworkRowFor(viewer, input.networkId);
    if (!NETWORK_VERSIONS.includes(source.inputVersion)) throw new ValidationError("That network was trained on other inputs", [{ path: "networkId", message: "Trained on other inputs" }]);
    let weights: number[];
    try {
      weights = tweakWeights(source, input.tweak).weights;
    } catch (error) {
      throw new ValidationError(`The network has ${error instanceof Error ? error.message : String(error)}`, [{ path: "tweak", message: "Unknown output" }]);
    }
    const [row] = await db
      .insert(tnnNetworks)
      .values({
        ownerId: viewer.sub,
        name: input.name,
        hidden: source.hidden,
        inputVersion: source.inputVersion,
        weights,
        trainingId: source.trainingId,
        generation: source.generation,
        exam: null,
      })
      .returning();
    return toPublicNetwork(row);
  },
  { describe: ([viewer, input], network) => ({ userId: viewer.sub, fromNetworkId: input.networkId, networkId: network?.id }) },
);

/**
 * A new network that plays what its output biases say (#416, the bridge's `seed`): a hand-written plan as a network
 * to train from. The hidden layer's input weights and biases are small and random (so a training can move the rest),
 * its links to the outputs 0: the outputs are the biases, whatever the inputs.
 */
export const seedNetwork = withAuditLog(
  "tnn.network.seed",
  async (
    viewer: Viewer,
    input: { name: string; version: number; hidden: number; biases: Record<string, number>; seed?: number; links?: number },
  ): Promise<PublicNetwork> => {
    if (!TRAINABLE_VERSIONS.includes(input.version)) {
      const message = `Version ${input.version} can't be trained: ${TRAINABLE_VERSIONS.join(", ")}`;
      throw new ValidationError(message, [{ path: "version", message }]);
    }
    const shape = shapeOf(input.hidden, input.version);
    const weights = new Array<number>(weightCount(shape)).fill(0);
    const firstLayer = shape.inputs * shape.hidden + shape.hidden;
    const rnd = dice(input.seed ?? 5);
    for (let index = 0; index < firstLayer; index++) weights[index] = 0.3 * rnd.gauss();
    // `links` (#416): the hidden layer's links to the outputs small and random, so the outputs move with what the
    // network sees from the start (0: they are its biases, whatever it sees)
    for (let index = firstLayer; index < firstLayer + shape.hidden * shape.outputs; index++) weights[index] = (input.links ?? 0) * rnd.gauss();
    let seeded: number[];
    try {
      seeded = tweakWeights({ hidden: input.hidden, weights, inputVersion: input.version }, input.biases).weights;
    } catch (error) {
      throw new ValidationError(`The network has ${error instanceof Error ? error.message : String(error)}`, [{ path: "biases", message: "Unknown output" }]);
    }
    const [row] = await db
      .insert(tnnNetworks)
      .values({ ownerId: viewer.sub, name: input.name, hidden: input.hidden, inputVersion: input.version, weights: seeded, trainingId: null, generation: null, exam: null })
      .returning();
    return toPublicNetwork(row);
  },
  { describe: ([viewer, input], network) => ({ userId: viewer.sub, version: input.version, networkId: network?.id }) },
);

export const renameNetwork = withAuditLog(
  "tnn.network.rename",
  async (viewer: Viewer, id: string, input: RenameNetworkInput): Promise<PublicNetwork> => {
    const { name } = RenameNetworkInputSchema.parse(input);
    await getNetworkRowFor(viewer, id);
    const [row] = await db.update(tnnNetworks).set({ name }).where(eq(tnnNetworks.id, id)).returning();
    return toPublicNetwork(row);
  },
  { describe: ([viewer, id]) => ({ userId: viewer.sub, networkId: id }) },
);

/** Shows a network on the public /networks page, or takes it off (#416): its owner's call (or an admin's). */
export const setNetworkExposed = withAuditLog(
  "tnn.network.expose",
  async (viewer: Viewer, id: string, input: ExposeNetworkInput): Promise<PublicNetwork> => {
    const { exposed } = ExposeNetworkInputSchema.parse(input);
    const current = await getNetworkRowFor(viewer, id);
    // exposing again keeps its date (the list's order)
    const exposedAt = exposed ? (current.exposedAt ?? new Date()) : null;
    // #914: named on /networks only when its owner shows it, told their name goes with it (an admin's tick names no one)
    const ownerNamed = exposed && (current.ownerId === viewer.sub || current.ownerNamed);
    const [row] = await db.update(tnnNetworks).set({ exposedAt, ownerNamed }).where(eq(tnnNetworks.id, id)).returning();
    return toPublicNetwork(row);
  },
  { describe: ([viewer, id, input]) => ({ userId: viewer.sub, networkId: id, exposed: input.exposed }) },
);

// --- the public /networks page (anyone, no session) ---------------------------------------------------

const exposedOnly = isNotNull(tnnNetworks.exposedAt);

/** The networks their owners expose, the latest first: what they are, how they did and who trained them (not their weights). */
export async function listExposedNetworks(): Promise<ExposedNetwork[]> {
  const rows = await db
    .select({ row: tnnNetworks, trainedBy: users.name })
    .from(tnnNetworks)
    .leftJoin(users, eq(users.id, tnnNetworks.ownerId))
    .where(exposedOnly)
    .orderBy(desc(tnnNetworks.exposedAt), asc(tnnNetworks.name));
  return rows.map(({ row, trainedBy }) =>
    ExposedNetworkSchema.parse({
      id: row.id,
      name: row.name,
      hidden: row.hidden,
      inputVersion: row.inputVersion,
      weightCount: row.weights.length,
      generation: row.generation,
      exam: row.exam ? ExamSchema.parse(row.exam) : null,
      exposedAt: row.exposedAt!.toISOString(),
      // #914: only where its owner showed it after being told so
      trainedBy: row.ownerNamed ? trainedBy?.trim() || null : null,
    }),
  );
}

/** An exposed network as a file to run (`armata-tnn.mjs`); a private or unknown one is "not found" alike. */
export async function getExposedNetworkFile(id: string): Promise<NetworkFile> {
  const [row] = await db
    .select()
    .from(tnnNetworks)
    .where(and(eq(tnnNetworks.id, id), exposedOnly))
    .limit(1);
  if (!row) throw new NotFoundError("Network not found");
  return networkFile({
    id: row.id,
    name: row.name,
    hidden: row.hidden,
    inputVersion: row.inputVersion,
    weights: row.weights,
    exam: row.exam ? ExamSchema.parse(row.exam) : null,
    exposedAt: row.exposedAt!.toISOString(),
  });
}

/** Agents playing it lose it (network_id set null): the worker then reports them in error. */
export const deleteNetwork = withAuditLog(
  "tnn.network.delete",
  async (viewer: Viewer, id: string): Promise<void> => {
    await getNetworkRowFor(viewer, id);
    await db.delete(tnnNetworks).where(eq(tnnNetworks.id, id));
  },
  { describe: ([viewer, id]) => ({ userId: viewer.sub, networkId: id }) },
);

// --- for the trainer (scripts/tnn-trainer.ts) and the agent worker ----------------------------------

/** The network an agent plays (the worker's read: no viewer). */
export async function getNetworkRow(id: string): Promise<TnnNetworkRow | null> {
  const [row] = await db.select().from(tnnNetworks).where(eq(tnnNetworks.id, id)).limit(1);
  return row ?? null;
}

/** A trainer starting: server trainings a dead trainer left running go back to the queue, stopping ones stop. */
export async function recoverTrainings(): Promise<void> {
  const server = eq(tnnTrainings.runner, "server");
  await db
    .update(tnnTrainings)
    .set({ status: "queued", progress: null })
    .where(and(eq(tnnTrainings.status, "running"), server));
  await db
    .update(tnnTrainings)
    .set({ status: "stopped", progress: null, finishedAt: new Date() })
    .where(and(eq(tnnTrainings.status, "stopping"), server));
}

/** The oldest queued server training, now running (one trainer at a time may take it; browsers play their own). */
export async function claimNextTraining(): Promise<TnnTrainingRow | null> {
  return db.transaction(async (tx) => {
    const [next] = await tx
      .select({ id: tnnTrainings.id })
      .from(tnnTrainings)
      // #430: only an authorised person's trainings get played
      .innerJoin(users, and(eq(users.id, tnnTrainings.ownerId), eq(users.status, "approved")))
      .where(and(eq(tnnTrainings.status, "queued"), eq(tnnTrainings.runner, "server")))
      .orderBy(asc(tnnTrainings.createdAt))
      .limit(1)
      .for("update", { of: tnnTrainings, skipLocked: true });
    if (!next) return null;
    const [row] = await tx
      .update(tnnTrainings)
      .set({ status: "running", startedAt: sql`coalesce(${tnnTrainings.startedAt}, now())` })
      .where(eq(tnnTrainings.id, next.id))
      .returning();
    return row ?? null;
  });
}

/** The weights it starts from: a kept network's, or null (from scratch). */
export async function startingWeights(row: TnnTrainingRow): Promise<number[] | null> {
  if (!row.fromNetworkId) return null;
  return (await getNetworkRow(row.fromNetworkId))?.weights ?? null;
}

export async function trainingStatus(id: string): Promise<TrainingStatus | null> {
  const [row] = await db.select({ status: tnnTrainings.status }).from(tnnTrainings).where(eq(tnnTrainings.id, id)).limit(1);
  return row?.status ?? null;
}

export async function setTrainingProgress(id: string, progress: TrainingProgress | null): Promise<void> {
  await db
    .update(tnnTrainings)
    .set({ progress: progress && TrainingProgressSchema.parse(progress) })
    .where(eq(tnnTrainings.id, id));
}

/** A generation done: its state (to carry on from) and its line on the chart. */
export async function saveGeneration(id: string, state: EsState, line: GenerationLine): Promise<void> {
  const parsed = GenerationLineSchema.parse(line);
  await db
    .update(tnnTrainings)
    .set({ state, history: sql`${tnnTrainings.history} || ${JSON.stringify([parsed])}::jsonb` })
    .where(eq(tnnTrainings.id, id));
}

/** The first state (before any generation): so a restart carries on with the same starting weights. */
export async function saveStartState(id: string, state: EsState): Promise<void> {
  await db.update(tnnTrainings).set({ state }).where(eq(tnnTrainings.id, id));
}

/** The trainer shutting down mid-training: queued again, carried on by the next trainer from its last generation. */
export async function requeueTraining(id: string): Promise<void> {
  await db
    .update(tnnTrainings)
    .set({ status: "queued", progress: null })
    .where(and(eq(tnnTrainings.id, id), eq(tnnTrainings.status, "running")));
}

export async function endTraining(id: string, status: Extract<TrainingStatus, "stopped" | "finished" | "failed">, error: string | null = null): Promise<void> {
  await db.update(tnnTrainings).set({ status, error, progress: null, finishedAt: new Date() }).where(eq(tnnTrainings.id, id));
}

// --- for a browser (the lab page playing a training on its person's computer) ----------------------------

/** A state a browser sends: the network's size must be the training's, and the generation its next. */
function checkState(row: TnnTrainingRow, state: EsState): void {
  const config = TrainingConfigSchema.parse(row.config);
  const n = weightCount(shapeOf(config.hidden, config.version ?? INPUT_VERSION));
  const sizes = [state.w.length, state.m.length, state.v.length, ...(state.best ? [state.best.w.length] : [])];
  if (sizes.some((size) => size !== n)) {
    throw new ValidationError(`The state's network has the wrong size (${n} weights expected)`, [{ path: "state", message: "Wrong size" }]);
  }
}

/**
 * This tab plays the training: a browser training that is queued, or running with no tab holding it (closed,
 * asleep). Answers the lease it holds it by and where to start from.
 */
export const claimBrowserTraining = withAuditLog(
  "tnn.training.claim",
  async (viewer: Viewer, id: string): Promise<{ training: PublicTraining; run: TrainingRun }> => {
    const leaseId = randomUUID();
    await settleAbandonedStops(and(eq(tnnTrainings.id, id), trainingsOf(viewer)));
    const row = await db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(tnnTrainings)
        .where(and(eq(tnnTrainings.id, id), trainingsOf(viewer)))
        .limit(1)
        .for("update");
      if (!current) throw new NotFoundError("Training not found");
      if (current.runner !== "browser") throw new ConflictError("This training runs on the server: resume it in the browser first");
      if (current.status === "running" && leaseHeld(current)) throw new ConflictError("Another browser tab is training it");
      if (current.status !== "queued" && current.status !== "running") throw new ConflictError(`The training is ${current.status}: resume it first`);
      const [claimed] = await tx
        .update(tnnTrainings)
        .set({ status: "running", leaseId, leaseUntil: leaseEnd(), progress: null, startedAt: sql`coalesce(${tnnTrainings.startedAt}, now())` })
        .where(eq(tnnTrainings.id, id))
        .returning();
      return claimed!;
    });
    const state = stateOf(row);
    return {
      training: toPublicTraining(row, (await keptFrom([row.id])).get(row.id)),
      run: {
        leaseId,
        leaseUntil: row.leaseUntil!.toISOString(),
        config: TrainingConfigSchema.parse(row.config),
        state: state ? EsStateSchema.parse(state) : null,
        from: state ? null : await startingWeights(row),
      },
    };
  },
  { describe: ([viewer, id]) => ({ userId: viewer.sub, trainingId: id }) },
);

/** The row under this lease (the tab still holds it), for update. */
async function leased(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], viewer: Viewer, id: string, leaseId: string) {
  const [row] = await tx
    .select()
    .from(tnnTrainings)
    .where(and(eq(tnnTrainings.id, id), trainingsOf(viewer)))
    .limit(1)
    .for("update");
  if (!row) return null;
  if (row.leaseId !== leaseId || (row.status !== "running" && row.status !== "stopping")) {
    throw new ConflictError("This tab no longer holds the training (another one took it over, or it was stopped)");
  }
  return row;
}

/**
 * A tab's report on the training it plays: still here (status), the first state, a whole generation, the
 * generation under way, the end, or letting it go. Each renews the lease; answers the status (null: deleted).
 * Not audited as a whole (a report every few seconds, as the server trainer's writes); the end and the let-go
 * are (finishBrowserTraining).
 */
export async function reportBrowserTraining(
  viewer: Viewer,
  id: string,
  input: TrainingReport,
): Promise<{ status: TrainingStatus | null; leaseUntil: string | null }> {
  const report = TrainingReportSchema.parse(input);
  if (report.op === "end" || report.op === "release") return finishBrowserTraining(viewer, id, report);
  return db.transaction(async (tx) => {
    const row = await leased(tx, viewer, id, report.leaseId);
    if (!row) return { status: null, leaseUntil: null };
    const leaseUntil = leaseEnd();
    const set: Partial<typeof tnnTrainings.$inferInsert> = { leaseUntil };
    if (report.op === "start") {
      // a first start only: a tab carrying a training on never overwrites what it carried on from
      if (row.state === null) {
        checkState(row, report.state);
        set.state = report.state;
      }
    } else if (report.op === "generation") {
      const gen = stateOf(row)?.gen ?? 0;
      if (report.line.gen !== report.state.gen) throw new ValidationError("The chart's line and the state are of different generations");
      // sent again (a retried request): already there
      if (report.state.gen <= gen) return { status: row.status, leaseUntil: leaseUntil.toISOString() };
      if (report.state.gen !== gen + 1) throw new ConflictError(`Generation ${report.state.gen} after ${gen}: the tab is out of step`);
      checkState(row, report.state);
      set.state = report.state;
      set.history = sql`${tnnTrainings.history} || ${JSON.stringify([GenerationLineSchema.parse(report.line)])}::jsonb`;
    } else if (report.op === "progress") {
      set.progress = report.progress;
    }
    await tx.update(tnnTrainings).set(set).where(eq(tnnTrainings.id, id));
    return { status: row.status, leaseUntil: leaseUntil.toISOString() };
  });
}

type EndReport = Extract<ReturnType<typeof TrainingReportSchema.parse>, { op: "end" | "release" }>;

/** The tab's training ended (stopped, finished, failed), or the tab lets it go (back in the queue, or stopped if asked to). */
export const finishBrowserTraining = withAuditLog(
  "tnn.training.release",
  async (viewer: Viewer, id: string, report: EndReport): Promise<{ status: TrainingStatus | null; leaseUntil: string | null }> =>
    db.transaction(async (tx) => {
      const row = await leased(tx, viewer, id, report.leaseId);
      if (!row) return { status: null, leaseUntil: null };
      const status: TrainingStatus = report.op === "end" ? report.status : row.status === "stopping" ? "stopped" : "queued";
      const ended = status !== "queued";
      await tx
        .update(tnnTrainings)
        .set({
          status,
          progress: null,
          leaseId: null,
          leaseUntil: null,
          ...(report.op === "end" ? { error: report.error } : {}),
          ...(ended ? { finishedAt: new Date() } : {}),
        })
        .where(eq(tnnTrainings.id, id));
      return { status, leaseUntil: null };
    }),
  { describe: ([viewer, id, report], result) => ({ userId: viewer.sub, trainingId: id, op: report.op, status: result?.status }) },
);
