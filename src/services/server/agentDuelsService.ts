import "server-only";
import { and, asc, count, desc, eq, inArray, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/lib/db";
import { agentDuels, agents, battles, users } from "@/lib/db/schema";
import { withAuditLog } from "@/lib/audit";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import type { SessionClaims } from "@/schemas/common/auth";
import { ACTIVE_DUELS_MAX, CreateDuelInputSchema, PublicDuelSchema, type CreateDuelInput, type DuelStatus, type DuelWinner, type PublicDuel } from "@/schemas/entities/duel";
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
    const { blueAgentId, redAgentId } = CreateDuelInputSchema.parse(input);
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
      const [row] = await tx.insert(agentDuels).values({ ownerId: viewer.sub, blueAgentId, redAgentId }).returning({ id: agentDuels.id });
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
      })
      .from(agentDuels)
      .innerJoin(blueAgents, eq(blueAgents.id, agentDuels.blueAgentId))
      .innerJoin(redAgents, eq(redAgents.id, agentDuels.redAgentId))
      .where(eq(agentDuels.id, next.id));
    return {
      id: row.id,
      blue: { agentId: row.blueId, name: row.blueName, credential: row.blueCredential },
      red: { agentId: row.redId, name: row.redName, credential: row.redCredential },
    };
  });
}

/** The worker's word on a duel: its room, its battle, how it ended. "done" and "failed" also stamp its end. */
export const markDuel = withAuditLog(
  "duel.mark",
  async (id: string, update: { status: DuelStatus; room?: string; battle?: string; detail?: string | null }): Promise<void> => {
    const finished = update.status === "done" || update.status === "failed";
    await db
      .update(agentDuels)
      .set({
        status: update.status,
        ...(update.room !== undefined ? { room: update.room } : {}),
        ...(update.battle !== undefined ? { battle: update.battle } : {}),
        ...(update.detail !== undefined ? { detail: update.detail } : {}),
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
