import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { tnnNetworks, tnnTrainings, type TnnNetworkRow, type TnnTrainingRow } from "@/lib/db/schema";
import { withAuditLog } from "@/lib/audit";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import type { SessionClaims } from "@/schemas/common/auth";
import {
  CreateTrainingInputSchema,
  ExamSchema,
  GenerationLineSchema,
  PublicNetworkSchema,
  PublicTrainingSchema,
  RenameNetworkInputSchema,
  TrainingActionSchema,
  TrainingConfigSchema,
  TrainingProgressSchema,
  type CreateTrainingInput,
  type GenerationLine,
  type PublicNetwork,
  type PublicTraining,
  type RenameNetworkInput,
  type TrainingAction,
  type TrainingProgress,
  type TrainingStatus,
} from "@/schemas/entities/tnn";
import type { EsState } from "@/lib/armata/tnn/es";
import { INPUT_VERSION } from "@/lib/armata/tnn/features";

/**
 * Tiny-net trainings and the networks kept from them. People create, stop, resume and delete trainings and
 * keep networks (owners their own, admins all); the trainer (`npm run trainer`) claims queued trainings and
 * writes their progress.
 */

type Viewer = Pick<SessionClaims, "sub" | "role">;

const trainingsOf = (viewer: Viewer) => (viewer.role === "admin" ? undefined : eq(tnnTrainings.ownerId, viewer.sub));
const networksOf = (viewer: Viewer) => (viewer.role === "admin" ? undefined : eq(tnnNetworks.ownerId, viewer.sub));

const stateOf = (row: TnnTrainingRow) => (row.state ?? null) as EsState | null;

export function toPublicTraining(row: TnnTrainingRow, networkIds: string[] = []): PublicTraining {
  const state = stateOf(row);
  return PublicTrainingSchema.parse({
    id: row.id,
    name: row.name,
    status: row.status,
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

export async function listTrainings(viewer: Viewer): Promise<PublicTraining[]> {
  const rows = await db.select().from(tnnTrainings).where(trainingsOf(viewer)).orderBy(desc(tnnTrainings.createdAt));
  const kept = await keptFrom(rows.map((row) => row.id));
  return rows.map((row) => toPublicTraining(row, kept.get(row.id)));
}

async function getTrainingRow(viewer: Viewer, id: string): Promise<TnnTrainingRow> {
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

export const createTraining = withAuditLog(
  "tnn.training.create",
  async (viewer: Viewer, input: CreateTrainingInput): Promise<PublicTraining> => {
    const { name, config, fromNetworkId } = CreateTrainingInputSchema.parse(input);
    if (fromNetworkId) {
      const from = await getNetworkRowFor(viewer, fromNetworkId);
      if (from.inputVersion !== INPUT_VERSION) {
        throw new ValidationError("That network was trained on other inputs: start from scratch", [
          { path: "fromNetworkId", message: "Trained on other inputs" },
        ]);
      }
      config.hidden = from.hidden;
    }
    const [row] = await db
      .insert(tnnTrainings)
      .values({ ownerId: viewer.sub, name, config, fromNetworkId: fromNetworkId ?? null })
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
      // a queued one stops at once; a running one after the game under way (the trainer sees "stopping")
      const status: TrainingStatus = row.status === "queued" ? "stopped" : "stopping";
      await db
        .update(tnnTrainings)
        .set({ status, ...(status === "stopped" ? { finishedAt: new Date(), progress: null } : {}) })
        .where(and(eq(tnnTrainings.id, id), eq(tnnTrainings.status, row.status)));
    } else if (action.action === "resume") {
      if (!RESUMABLE.includes(row.status)) throw new ConflictError(`The training is ${row.status}`);
      const config = TrainingConfigSchema.parse(row.config);
      const gen = stateOf(row)?.gen ?? 0;
      // more generations: n more than it has played, or (without n) carry on to its limit, or 10 more past it
      config.generations = action.generations ? gen + action.generations : Math.max(config.generations, gen + 10);
      await db.update(tnnTrainings).set({ status: "queued", config, error: null, finishedAt: null }).where(eq(tnnTrainings.id, id));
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
          inputVersion: INPUT_VERSION,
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

/** A trainer starting: trainings a dead trainer left running go back to the queue, stopping ones stop. */
export async function recoverTrainings(): Promise<void> {
  await db.update(tnnTrainings).set({ status: "queued", progress: null }).where(eq(tnnTrainings.status, "running"));
  await db
    .update(tnnTrainings)
    .set({ status: "stopped", progress: null, finishedAt: new Date() })
    .where(eq(tnnTrainings.status, "stopping"));
}

/** The oldest queued training, now running (one trainer at a time may take it). */
export async function claimNextTraining(): Promise<TnnTrainingRow | null> {
  return db.transaction(async (tx) => {
    const [next] = await tx
      .select({ id: tnnTrainings.id })
      .from(tnnTrainings)
      .where(eq(tnnTrainings.status, "queued"))
      .orderBy(asc(tnnTrainings.createdAt))
      .limit(1)
      .for("update", { skipLocked: true });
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
