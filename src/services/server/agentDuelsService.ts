import "server-only";
import { and, asc, count, desc, eq, inArray, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/lib/db";
import { agentDuels, agents, battles, duelSeries, users } from "@/lib/db/schema";
import { withAuditLog } from "@/lib/audit";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import type { SessionClaims } from "@/schemas/common/auth";
import {
  ACTIVE_DUELS_MAX,
  ACTIVE_SERIES_MAX,
  CreateDuelInputSchema,
  PublicDuelSchema,
  PublicSeriesSchema,
  type CreateDuelInput,
  type DuelStatus,
  type DuelWinner,
  type PublicDuel,
  type PublicSeries,
} from "@/schemas/entities/duel";
import type { DuelToHost } from "@/lib/armata/duel";

/**
 * Agent duels: a person's two agents fighting each other in a private room. People ask for one and list theirs; the
 * agent worker claims the next, hosts it (it holds the credentials) and says how it went. The outcome is read from
 * the agents' own records of the battle (`battles`, by the battle id the duel keeps).
 */

type Viewer = Pick<SessionClaims, "sub" | "role">;

const ACTIVE: DuelStatus[] = ["queued", "hosting", "playing"];
/** the duels a person sees, newest first */
const LIST_LIMIT = 20;

const blueAgents = alias(agents, "blue_agents");
const redAgents = alias(agents, "red_agents");

/** The result an agent recorded for its battle, as the duel's winner. */
function winnerOf(blueResult: string | null | undefined, redResult: string | null | undefined): DuelWinner | null {
  if (blueResult === "won" || redResult === "lost") return "blue";
  if (redResult === "won" || blueResult === "lost") return "red";
  if (blueResult === "draw" || redResult === "draw") return "draw";
  return null;
}

/** Duels as the page shows them: both agents' names, each one's record of the battle and the winner when known. */
async function publicDuels(where: SQL | undefined, limit = LIST_LIMIT): Promise<PublicDuel[]> {
  const rows = await db
    .select({ duel: agentDuels, blueName: blueAgents.name, redName: redAgents.name })
    .from(agentDuels)
    .innerJoin(blueAgents, eq(blueAgents.id, agentDuels.blueAgentId))
    .innerJoin(redAgents, eq(redAgents.id, agentDuels.redAgentId))
    .where(where)
    .orderBy(desc(agentDuels.createdAt))
    .limit(limit);
  const battleIds = [...new Set(rows.flatMap((row) => (row.duel.battle ? [row.duel.battle] : [])))];
  const agentIds = [...new Set(rows.flatMap((row) => [row.duel.blueAgentId, row.duel.redAgentId]))];
  const records = battleIds.length
    ? await db
        .select({ id: battles.id, agentId: battles.agentId, battle: battles.battle, result: battles.result })
        .from(battles)
        .where(and(inArray(battles.battle, battleIds), inArray(battles.agentId, agentIds)))
        .orderBy(asc(battles.startedAt))
    : [];
  // the latest record wins should an agent have two for the same battle
  const recordOf = new Map(records.map((record) => [`${record.agentId}:${record.battle}`, record]));
  return rows.map(({ duel, blueName, redName }) => {
    const blue = duel.battle ? recordOf.get(`${duel.blueAgentId}:${duel.battle}`) : undefined;
    const red = duel.battle ? recordOf.get(`${duel.redAgentId}:${duel.battle}`) : undefined;
    return PublicDuelSchema.parse({
      id: duel.id,
      status: duel.status,
      blue: { agentId: duel.blueAgentId, name: blueName, battleId: blue?.id ?? null },
      red: { agentId: duel.redAgentId, name: redName, battleId: red?.id ?? null },
      room: duel.room,
      battle: duel.battle,
      detail: duel.detail,
      winner: winnerOf(blue?.result, red?.result),
      createdAt: duel.createdAt.toISOString(),
      startedAt: duel.startedAt?.toISOString() ?? null,
      finishedAt: duel.finishedAt?.toISOString() ?? null,
    });
  });
}

/** The viewer's own duels (an admin's too: a duel is between its owner's agents), newest first. */
export async function listDuels(viewer: Viewer): Promise<PublicDuel[]> {
  return publicDuels(eq(agentDuels.ownerId, viewer.sub));
}

/**
 * Asks the agent worker for a duel between two of the viewer's own agents (an admin: any), both enabled (the worker plays only those),
 * and no more than ACTIVE_DUELS_MAX waiting or under way.
 */
export const createDuel = withAuditLog(
  "duel.create",
  async (viewer: Viewer, input: CreateDuelInput): Promise<PublicDuel> => {
    const { blueAgentId, redAgentId, series } = CreateDuelInputSchema.parse(input);
    const owned = await db
      .select({ id: agents.id, name: agents.name, enabled: agents.enabled })
      .from(agents)
      // the viewer's own agents; an admin's any (as the agents list shows them: agentsService's `visibleTo`)
      .where(and(inArray(agents.id, [blueAgentId, redAgentId]), viewer.role === "admin" ? undefined : eq(agents.ownerId, viewer.sub)));
    const blue = owned.find((agent) => agent.id === blueAgentId);
    const red = owned.find((agent) => agent.id === redAgentId);
    if (!blue || !red) throw new NotFoundError("Agent not found");
    for (const [side, agent] of [["blueAgentId", blue], ["redAgentId", red]] as const) {
      if (!agent.enabled) throw new ValidationError(`${agent.name} is disabled: enable it first`, [{ path: side, message: "Disabled" }]);
    }
    // counted and kept in one transaction, its owner's row locked: duels asked for at once can't pass the limit together
    const id = await db.transaction(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, viewer.sub)).for("update");
      const [{ active }] = await tx
        .select({ active: count() })
        .from(agentDuels)
        .where(and(eq(agentDuels.ownerId, viewer.sub), inArray(agentDuels.status, ACTIVE)));
      if (active >= ACTIVE_DUELS_MAX) throw new ConflictError(`You already have ${ACTIVE_DUELS_MAX} duels waiting or under way`);
      // #945: a series: its first duel now, the next ones queued by the worker as each ends (sides swapped)
      let seriesId: string | null = null;
      if (series) {
        const [{ going }] = await tx
          .select({ going: count() })
          .from(duelSeries)
          .where(and(eq(duelSeries.ownerId, viewer.sub), eq(duelSeries.active, true)));
        if (going >= ACTIVE_SERIES_MAX) throw new ConflictError(`You already have ${ACTIVE_SERIES_MAX} series going: stop one first`);
        const [made] = await tx
          .insert(duelSeries)
          .values({ ownerId: viewer.sub, firstAgentId: blueAgentId, secondAgentId: redAgentId, speed: series.speed })
          .returning({ id: duelSeries.id });
        seriesId = made!.id;
      }
      const [row] = await tx
        .insert(agentDuels)
        .values({ ownerId: viewer.sub, blueAgentId, redAgentId, ...(seriesId ? { seriesId, arena: true, speed: series!.speed } : {}) })
        .returning({ id: agentDuels.id });
      return row!.id;
    });
    const [duel] = await publicDuels(eq(agentDuels.id, id), 1);
    return duel;
  },
  { describe: ([viewer, input], duel) => ({ userId: viewer.sub, blueAgentId: input.blueAgentId, redAgentId: input.redAgentId, duelId: duel?.id }) },
);

// --- for the agent worker (scripts/agent-worker.ts) ------------------------------------------------

/**
 * Moves the oldest queued duel of an authorised person (#430) to "hosting" and returns it with both agents'
 * credentials: only the worker calls this, and what it returns never leaves the server. Not audited, like
 * claimNextTraining: the worker asks every 10 s; the duel's own marks (duel.mark) and the worker's log follow it.
 */
export async function claimNextDuel(): Promise<DuelToHost | null> {
  return db.transaction(async (tx) => {
    const [next] = await tx
      .select({ id: agentDuels.id })
      .from(agentDuels)
      .innerJoin(users, and(eq(users.id, agentDuels.ownerId), eq(users.status, "approved")))
      .where(eq(agentDuels.status, "queued"))
      .orderBy(asc(agentDuels.createdAt))
      .limit(1)
      .for("update", { of: agentDuels, skipLocked: true });
    if (!next) return null;
    await tx.update(agentDuels).set({ status: "hosting", startedAt: new Date() }).where(eq(agentDuels.id, next.id));
    const [row] = await tx
      .select({
        id: agentDuels.id,
        blueId: blueAgents.id,
        blueName: blueAgents.name,
        blueCredential: blueAgents.credential,
        redId: redAgents.id,
        redName: redAgents.name,
        redCredential: redAgents.credential,
        arena: agentDuels.arena,
        speed: agentDuels.speed,
      })
      .from(agentDuels)
      .innerJoin(blueAgents, eq(blueAgents.id, agentDuels.blueAgentId))
      .innerJoin(redAgents, eq(redAgents.id, agentDuels.redAgentId))
      .where(eq(agentDuels.id, next.id));
    return {
      id: row.id,
      blue: { agentId: row.blueId, name: row.blueName, credential: row.blueCredential },
      red: { agentId: row.redId, name: row.redName, credential: row.redCredential },
      ...(row.arena ? { arena: { speed: row.speed ?? 8 } } : {}),
    };
  });
}

/** The worker's word on a duel: its room, its battle, how it ended. "done" and "failed" also stamp its end. */
export const markDuel = withAuditLog(
  "duel.mark",
  async (id: string, update: { status: DuelStatus; room?: string; battle?: string; detail?: string | null; summary?: unknown }): Promise<void> => {
    const finished = update.status === "done" || update.status === "failed";
    await db
      .update(agentDuels)
      .set({
        status: update.status,
        ...(update.room !== undefined ? { room: update.room } : {}),
        ...(update.battle !== undefined ? { battle: update.battle } : {}),
        ...(update.detail !== undefined ? { detail: update.detail } : {}),
        ...(update.summary !== undefined ? { summary: update.summary } : {}),
        ...(finished ? { finishedAt: new Date() } : {}),
      })
      .where(eq(agentDuels.id, id));
  },
  { describe: ([id, update]) => ({ duelId: id, status: update.status, room: update.room, battle: update.battle }) },
);

/** On the worker's start: a duel it was hosting when it stopped is over (its room went with it). */
export const failInterruptedDuels = withAuditLog(
  "duel.interrupted",
  async (detail: string): Promise<number> => {
    const rows = await db
      .update(agentDuels)
      .set({ status: "failed", detail, finishedAt: new Date() })
      .where(inArray(agentDuels.status, ["hosting", "playing"]))
      .returning({ id: agentDuels.id });
    return rows.length;
  },
  { describe: (_args, failed) => ({ failed }) },
);

/**
 * Whether the duel's battle is over as its agents recorded it: one of them saw it finish (the battle server said so),
 * or both have their record and neither is still running.
 */
export async function duelBattleOver(battle: string, agentIds: string[]): Promise<boolean> {
  const rows = await db
    .select({ status: battles.status })
    .from(battles)
    .where(and(eq(battles.battle, battle), inArray(battles.agentId, agentIds)));
  if (rows.some((row) => row.status === "finished")) return true;
  return rows.length >= agentIds.length && rows.every((row) => row.status !== "running");
}

// --- #945, duel series: two agents fighting again and again in arenas, the home page's score ---------------

/** A series' standing: its agents, its score from its duels' recorded winners, the duel under way, the latest ones. */
async function seriesOf(row: typeof duelSeries.$inferSelect): Promise<PublicSeries> {
  const [first] = await db.select({ name: agents.name }).from(agents).where(eq(agents.id, row.firstAgentId));
  const [second] = await db.select({ name: agents.name }).from(agents).where(eq(agents.id, row.secondAgentId));
  const duels = await publicDuels(eq(agentDuels.seriesId, row.id), SERIES_DUELS_READ);
  let firstWins = 0;
  let secondWins = 0;
  let draws = 0;
  let failed = 0;
  const results = duels
    .filter((duel) => duel.status === "done" || duel.status === "failed")
    .map((duel) => {
      const firstBlue = duel.blue.agentId === row.firstAgentId;
      const winner = duel.winner === "draw" ? "draw" : duel.winner === null ? null : (duel.winner === "blue") === firstBlue ? "first" : "second";
      if (winner === "first") firstWins += 1;
      else if (winner === "second") secondWins += 1;
      else if (winner === "draw") draws += 1;
      else failed += 1;
      return { winner, firstBlue, finishedAt: duel.finishedAt } as const;
    });
  const current = duels.find((duel) => ACTIVE.includes(duel.status));
  return PublicSeriesSchema.parse({
    id: row.id,
    active: row.active,
    speed: row.speed,
    first: { agentId: row.firstAgentId, name: first?.name ?? "?" },
    second: { agentId: row.secondAgentId, name: second?.name ?? "?" },
    wins: { first: firstWins, second: secondWins },
    draws,
    failed,
    current: current ? { status: current.status, room: current.room, firstBlue: current.blue.agentId === row.firstAgentId } : null,
    recent: results.slice(0, SERIES_RECENT),
    createdAt: row.createdAt.toISOString(),
  });
}

/** the duels of a series its score counts (the newest; a series runs for days at a few minutes a duel) */
const SERIES_DUELS_READ = 2000;
/** the latest results a series shows */
const SERIES_RECENT = 12;

/** The viewer's own series, newest first. */
export async function listSeries(viewer: Viewer): Promise<PublicSeries[]> {
  const rows = await db.select().from(duelSeries).where(eq(duelSeries.ownerId, viewer.sub)).orderBy(desc(duelSeries.createdAt)).limit(5);
  return Promise.all(rows.map(seriesOf));
}

/** Stops one of the viewer's series (an admin: any): no more duels are queued; one waiting is dropped, one under way ends as it does. */
export const stopSeries = withAuditLog(
  "duel.series.stop",
  async (viewer: Viewer, id: string): Promise<PublicSeries> => {
    const [row] = await db
      .update(duelSeries)
      .set({ active: false, stoppedAt: new Date() })
      .where(and(eq(duelSeries.id, id), viewer.role === "admin" ? undefined : eq(duelSeries.ownerId, viewer.sub)))
      .returning();
    if (!row) throw new NotFoundError("Series not found");
    await db
      .update(agentDuels)
      .set({ status: "failed", detail: "The series was stopped", finishedAt: new Date() })
      .where(and(eq(agentDuels.seriesId, id), eq(agentDuels.status, "queued")));
    return seriesOf(row);
  },
  { describe: ([viewer, id]) => ({ userId: viewer.sub, seriesId: id }) },
);

/**
 * The worker's: the next duel of every active series with none waiting or under way, its sides swapped from the last
 * (Blue the first agent on an even count). An authorised owner's, both agents enabled. Returns how many it queued.
 */
export async function queueSeriesDuels(): Promise<number> {
  const series = await db
    .select({ row: duelSeries })
    .from(duelSeries)
    .innerJoin(users, and(eq(users.id, duelSeries.ownerId), eq(users.status, "approved")))
    .where(eq(duelSeries.active, true));
  let queued = 0;
  for (const { row } of series) {
    const made = await db.transaction(async (tx) => {
      // one worker at a time on a series (the row locked), and none queued while one waits or plays
      const [locked] = await tx.select({ id: duelSeries.id }).from(duelSeries).where(and(eq(duelSeries.id, row.id), eq(duelSeries.active, true))).for("update", { skipLocked: true });
      if (!locked) return false;
      const [{ going }] = await tx.select({ going: count() }).from(agentDuels).where(and(eq(agentDuels.seriesId, row.id), inArray(agentDuels.status, ACTIVE)));
      if (going > 0) return false;
      const both = await tx.select({ id: agents.id, enabled: agents.enabled }).from(agents).where(inArray(agents.id, [row.firstAgentId, row.secondAgentId]));
      if (both.length < 2 || both.some((agent) => !agent.enabled)) return false;
      const [{ played }] = await tx.select({ played: count() }).from(agentDuels).where(eq(agentDuels.seriesId, row.id));
      const [blueAgentId, redAgentId] = played % 2 === 0 ? [row.firstAgentId, row.secondAgentId] : [row.secondAgentId, row.firstAgentId];
      await tx.insert(agentDuels).values({ ownerId: row.ownerId, blueAgentId, redAgentId, arena: true, speed: row.speed, seriesId: row.id });
      return true;
    });
    if (made) queued += 1;
  }
  return queued;
}

/** #945, the home page's arena: the latest active series (else the latest), its agents by name only. */
export async function publicArena(): Promise<Omit<PublicSeries, "id" | "first" | "second"> & { first: { name: string }; second: { name: string } } | null> {
  const [row] = await db.select().from(duelSeries).orderBy(desc(duelSeries.active), desc(duelSeries.createdAt)).limit(1);
  if (!row) return null;
  const series: Partial<PublicSeries> = await seriesOf(row);
  const { first, second } = series as PublicSeries;
  delete series.id;
  return { ...(series as PublicSeries), first: { name: first.name }, second: { name: second.name } };
}
