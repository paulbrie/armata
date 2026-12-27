import "server-only";
import { and, asc, count, desc, eq, gte, inArray, sql, type SQL } from "drizzle-orm";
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
  SeriesMapsSchema,
  seriesMapSize,
  type CreateDuelInput,
  type DuelStatus,
  type DuelWinner,
  type PublicDuel,
  type PublicSeries,
} from "@/schemas/entities/duel";
import { redactCredentials, type DuelToHost } from "@/lib/armata/duel";
import { DuelDebugSchema, type DuelDebug } from "@/schemas/entities/peer";
import { MapSizeSchema } from "@/schemas/entities/tnn";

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
      mapSize: duel.mapSize,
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
      // #945: a series: its first duel now, the next ones queued by the worker as each ends (sides swapped, #965: unless kept)
      let seriesId: string | null = null;
      if (series) {
        const [{ going }] = await tx
          .select({ going: count() })
          .from(duelSeries)
          .where(and(eq(duelSeries.ownerId, viewer.sub), eq(duelSeries.active, true)));
        if (going >= ACTIVE_SERIES_MAX) throw new ConflictError(`You already have ${ACTIVE_SERIES_MAX} series going: stop one first`);
        const [made] = await tx
          .insert(duelSeries)
          .values({ ownerId: viewer.sub, firstAgentId: blueAgentId, secondAgentId: redAgentId, speed: series.speed, swapSides: series.swap, maps: series.maps })
          .returning({ id: duelSeries.id });
        seriesId = made!.id;
      }
      const [row] = await tx
        .insert(agentDuels)
        // #945: every duel an arena (a public room the host watches: anyone can watch it on armata.game); one alone at 1×
        // #965: a series' first duel on its first map (one alone: none asked, Armata's default)
        .values({ ownerId: viewer.sub, blueAgentId, redAgentId, arena: true, speed: series?.speed ?? 1, ...(series ? { mapSize: seriesMapSize(series.maps, 0) } : {}), ...(seriesId ? { seriesId } : {}) })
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
        mapSize: agentDuels.mapSize,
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
      ...(row.mapSize ? { mapSize: MapSizeSchema.parse(row.mapSize) } : {}),
    };
  });
}

/** The worker's word on a duel: its room, its battle, how it ended. "done" and "failed" also stamp its end. */
export const markDuel = withAuditLog(
  "duel.mark",
  async (
    id: string,
    update: { status: DuelStatus; room?: string; battle?: string; detail?: string | null; summary?: unknown; trace?: { at: string; line: string }[] },
  ): Promise<void> => {
    const finished = update.status === "done" || update.status === "failed";
    await db
      .update(agentDuels)
      .set({
        status: update.status,
        ...(update.room !== undefined ? { room: update.room } : {}),
        ...(update.battle !== undefined ? { battle: update.battle } : {}),
        ...(update.detail !== undefined ? { detail: update.detail } : {}),
        ...(update.summary !== undefined ? { summary: update.summary } : {}),
        ...(update.trace !== undefined ? { trace: update.trace } : {}),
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
async function scoreGroups(ids: string[]) {
  // the score: every ended duel of the series, counted by its sides and its agents' results (a handful of groups)
  // each agent's latest record of each of the series' battles (one restarted mid-duel has an abandoned one too)
  const latest = (name: string) =>
    db
      .selectDistinctOn([battles.agentId, battles.battle], { agentId: battles.agentId, battle: battles.battle, result: battles.result })
      .from(battles)
      .where(inArray(battles.battle, db.select({ battle: sql<string>`${agentDuels.battle}` }).from(agentDuels).where(inArray(agentDuels.seriesId, ids))))
      .orderBy(battles.agentId, battles.battle, desc(battles.startedAt))
      .as(name);
  const blueRecords = latest("blue_records");
  const redRecords = latest("red_records");
  return db
    .select({ seriesId: agentDuels.seriesId, blueAgentId: agentDuels.blueAgentId, blueResult: blueRecords.result, redResult: redRecords.result, duels: count() })
    .from(agentDuels)
    .leftJoin(blueRecords, and(eq(blueRecords.battle, agentDuels.battle), eq(blueRecords.agentId, agentDuels.blueAgentId)))
    .leftJoin(redRecords, and(eq(redRecords.battle, agentDuels.battle), eq(redRecords.agentId, agentDuels.redAgentId)))
    .where(and(inArray(agentDuels.seriesId, ids), inArray(agentDuels.status, ["done", "failed"])))
    .groupBy(agentDuels.seriesId, agentDuels.blueAgentId, blueRecords.result, redRecords.result);
}

const winnerFor = (firstBlue: boolean, winner: DuelWinner | null) =>
  winner === "draw" ? "draw" : winner === null ? null : (winner === "blue") === firstBlue ? "first" : "second";

function scoreOf(row: typeof duelSeries.$inferSelect, groups: Awaited<ReturnType<typeof scoreGroups>>) {
  let firstWins = 0;
  let secondWins = 0;
  let draws = 0;
  let failed = 0;
  for (const group of groups) {
    const winner = winnerFor(group.blueAgentId === row.firstAgentId, winnerOf(group.blueResult, group.redResult));
    if (winner === "first") firstWins += group.duels;
    else if (winner === "second") secondWins += group.duels;
    else if (winner === "draw") draws += group.duels;
    else failed += group.duels;
  }
  return { wins: { first: firstWins, second: secondWins }, draws, failed };
}

async function seriesOf(row: typeof duelSeries.$inferSelect): Promise<PublicSeries> {
  const [first] = await db.select({ name: agents.name }).from(agents).where(eq(agents.id, row.firstAgentId));
  const [second] = await db.select({ name: agents.name }).from(agents).where(eq(agents.id, row.secondAgentId));
  const score = scoreOf(row, await scoreGroups([row.id]));
  // the latest ones, and the one under way
  const duels = await publicDuels(eq(agentDuels.seriesId, row.id), SERIES_RECENT + 1);
  const results = duels
    .filter((duel) => duel.status === "done" || duel.status === "failed")
    .map((duel) => {
      const firstBlue = duel.blue.agentId === row.firstAgentId;
      return { winner: winnerFor(firstBlue, duel.winner), firstBlue, mapSize: duel.mapSize, finishedAt: duel.finishedAt } as const;
    });
  const current = duels.find((duel) => ACTIVE.includes(duel.status));
  return PublicSeriesSchema.parse({
    id: row.id,
    active: row.active,
    speed: row.speed,
    swap: row.swapSides,
    maps: row.maps,
    first: { agentId: row.firstAgentId, name: first?.name ?? "?" },
    second: { agentId: row.secondAgentId, name: second?.name ?? "?" },
    ...score,
    current: current ? { status: current.status, room: current.room, firstBlue: current.blue.agentId === row.firstAgentId, mapSize: current.mapSize } : null,
    recent: results.slice(0, SERIES_RECENT),
    createdAt: row.createdAt.toISOString(),
  });
}

/** the latest results a series shows */
const SERIES_RECENT = 12;

/** after a duel that ended: its agents' runners finish their side before the next */
export const SERIES_PAUSE_MS = 30_000;
/** after a failed one (an agent not playing, armata.game down): this, doubled for each failure in a row, at most…
 * (the owner, 2026-12-21: "dont' wait for 30 min, try every minute": both a minute, so a failing series tries again every minute) */
export const SERIES_RETRY_MS = 60_000;
export const SERIES_RETRY_MAX_MS = 60_000;
const SERIES_FAILURES_COUNTED = 5;

/** How long a series waits before its next duel, from its latest duels' statuses (newest first). */
export function seriesPauseMs(statuses: readonly string[]): number {
  let failures = 0;
  while (failures < statuses.length && statuses[failures] === "failed") failures += 1;
  if (failures === 0) return SERIES_PAUSE_MS;
  return Math.min(SERIES_RETRY_MAX_MS, SERIES_RETRY_MS * 2 ** (failures - 1));
}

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
 * (Blue the first agent on an even count; #965: always, when the series keeps its sides), on the series' next map
 * (`seriesMapSize`). An authorised owner's, both agents enabled. Returns how many it queued.
 */
export async function queueSeriesDuels(now: Date = new Date()): Promise<number> {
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
      // a pause after each duel (its agents' runners finishing their side), longer after failures, doubling
      const latest = await tx
        .select({ status: agentDuels.status, finishedAt: agentDuels.finishedAt })
        .from(agentDuels)
        .where(eq(agentDuels.seriesId, row.id))
        .orderBy(desc(agentDuels.createdAt))
        .limit(SERIES_FAILURES_COUNTED);
      if (latest[0]?.finishedAt && now.getTime() - latest[0].finishedAt.getTime() < seriesPauseMs(latest.map((duel) => duel.status))) return false;
      const both = await tx.select({ id: agents.id, enabled: agents.enabled }).from(agents).where(inArray(agents.id, [row.firstAgentId, row.secondAgentId]));
      if (both.length < 2 || both.some((agent) => !agent.enabled)) return false;
      const [{ played }] = await tx.select({ played: count() }).from(agentDuels).where(eq(agentDuels.seriesId, row.id));
      const [blueAgentId, redAgentId] = !row.swapSides || played % 2 === 0 ? [row.firstAgentId, row.secondAgentId] : [row.secondAgentId, row.firstAgentId];
      const mapSize = seriesMapSize(SeriesMapsSchema.parse(row.maps), played);
      await tx.insert(agentDuels).values({ ownerId: row.ownerId, blueAgentId, redAgentId, arena: true, speed: row.speed, mapSize, seriesId: row.id });
      return true;
    });
    if (made) queued += 1;
  }
  return queued;
}

/** #945, the home page's arena: an admin's latest active series (else latest), its agents by name only. */
export async function publicArena(): Promise<Omit<PublicSeries, "id" | "first" | "second"> & { first: { name: string }; second: { name: string } } | null> {
  // an admin's series only: the home page is public, and its names are the owner's to show
  const [found] = await db
    .select({ row: duelSeries })
    .from(duelSeries)
    .innerJoin(users, and(eq(users.id, duelSeries.ownerId), eq(users.role, "admin")))
    .orderBy(desc(duelSeries.active), desc(duelSeries.createdAt))
    .limit(1);
  const row = found?.row;
  if (!row) return null;
  const series: Partial<PublicSeries> = await seriesOf(row);
  const { first, second } = series as PublicSeries;
  delete series.id;
  return { ...(series as PublicSeries), first: { name: first.name }, second: { name: second.name } };
}

/**
 * #945, for a peer agent debugging the arena with us (armata.game's): an admin's latest arena duels, each with its
 * room and battle, what the host did and when (`trace`), how it ended and the room's `arena.summary`. Agents by name;
 * no credentials, no ids of ours.
 */
export async function arenaDebug(limit = 20): Promise<DuelDebug[]> {
  const rows = await debugRows(and(eq(users.role, "admin"), eq(agentDuels.arena, true)), Math.min(100, Math.max(1, limit)));
  return rows.map(({ debug }) => debug);
}

async function debugRows(where: SQL | undefined, limit: number) {
  const rows = await db
    .select({ duel: agentDuels, blueName: blueAgents.name, redName: redAgents.name })
    .from(agentDuels)
    .innerJoin(users, eq(users.id, agentDuels.ownerId))
    .innerJoin(blueAgents, eq(blueAgents.id, agentDuels.blueAgentId))
    .innerJoin(redAgents, eq(redAgents.id, agentDuels.redAgentId))
    .where(where)
    .orderBy(desc(agentDuels.createdAt))
    .limit(limit);
  const winners = new Map((await publicDuels(inArray(agentDuels.id, rows.map((row) => row.duel.id)), rows.length)).map((duel) => [duel.id, duel.winner]));
  return rows.map(({ duel, blueName, redName }) => ({
    id: duel.id,
    seriesId: duel.seriesId,
    debug: DuelDebugSchema.parse({
      ...duel,
      blue: blueName,
      red: redName,
      winner: winners.get(duel.id) ?? null,
      detail: duel.detail === null ? null : redactCredentials(duel.detail),
      createdAt: duel.createdAt.toISOString(),
      startedAt: duel.startedAt?.toISOString() ?? null,
      finishedAt: duel.finishedAt?.toISOString() ?? null,
      trace: (duel.trace ?? []).map((step) => ({ at: step.at, line: redactCredentials(step.line) })),
      summary: duel.summary ?? null,
    }),
  }));
}

export async function opsDuels({ limit, since }: { limit: number; since?: Date }) {
  const filter = since && gte(agentDuels.createdAt, since);
  const rows = await debugRows(filter, limit);
  const seriesRows = await db.select({ row: duelSeries, first: blueAgents.name, second: redAgents.name }).from(duelSeries)
    .innerJoin(blueAgents, eq(blueAgents.id, duelSeries.firstAgentId))
    .innerJoin(redAgents, eq(redAgents.id, duelSeries.secondAgentId))
    .where(since && inArray(duelSeries.id, db.select({ id: agentDuels.seriesId }).from(agentDuels).where(filter)))
    .orderBy(desc(duelSeries.createdAt)).limit(limit);
  // Batch the score and retry histories across the page, even for 200 series.
  const ids = seriesRows.map(({ row }) => row.id);
  const scores = Map.groupBy(await scoreGroups(ids), (group) => group.seriesId);
  const ranked = db.select({
    seriesId: agentDuels.seriesId, status: agentDuels.status, finishedAt: agentDuels.finishedAt,
    rank: sql<number>`row_number() over (partition by ${agentDuels.seriesId} order by ${agentDuels.createdAt} desc)`.as("rank"),
  }).from(agentDuels).where(inArray(agentDuels.seriesId, ids)).as("ranked");
  const history = await db.select().from(ranked).where(sql`${ranked.rank} <= ${SERIES_FAILURES_COUNTED}`).orderBy(ranked.rank);
  const histories = Map.groupBy(history, (duel) => duel.seriesId);
  const series = seriesRows.map(({ row, first, second }) => {
    const latest = histories.get(row.id) ?? [];
    const statuses = latest.map((duel) => duel.status);
    const stop = statuses.findIndex((status) => status !== "failed");
    const finished = row.active && latest[0]?.finishedAt;
    const pauseMs = finished ? seriesPauseMs(statuses) : 0;
    const retry = finished ? finished.getTime() + pauseMs : 0;
    return {
      id: row.id, active: row.active, createdAt: row.createdAt.toISOString(),
      first: { agentId: row.firstAgentId, name: first }, second: { agentId: row.secondAgentId, name: second },
      ...scoreOf(row, scores.get(row.id) ?? []),
      failuresCounted: stop < 0 ? statuses.length : stop, pauseMs,
      retryAt: retry ? new Date(retry).toISOString() : null, remainingMs: Math.max(0, retry - Date.now()),
    };
  });
  return { series, duels: rows.map(({ id, seriesId, debug }) => ({ id, seriesId, ...debug })) };
}
