import "server-only";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { version } from "../../../package.json";
import { db } from "@/lib/db";
import { agentLogs, agents, battles, opsLogs, opsWorker } from "@/lib/db/schema";
import { deployedCommit, deploymentFlags } from "@/lib/env";
import { opsSink } from "@/lib/logger";
import { WorkerSchema, type OpsQuery } from "@/schemas/api/ops";
import { AGENT_LOG_LEVELS } from "@/schemas/entities/agent";

async function workerState() {
  const [row] = await db.select().from(opsWorker).where(eq(opsWorker.id, 1));
  const snapshot = WorkerSchema.safeParse(row?.snapshot).data;
  const fresh = !!snapshot && Date.now() - row.seen.getTime() < 20000;
  return { snapshot, fresh, seen: row?.seen.toISOString() ?? null };
}

export async function opsStatus() {
  const state = await workerState().catch(() => null);
  const snapshot = state?.snapshot;
  const uptimeSeconds = process.uptime();
  return {
    version, commit: deployedCommit, databaseHealthy: !!state, env: deploymentFlags,
    server: { startedAt: new Date(Date.now() - uptimeSeconds * 1000).toISOString(), uptimeSeconds, dropped: opsSink.dropped },
    worker: {
      fresh: !!state?.fresh, seen: state?.seen ?? null, startedAt: snapshot?.startedAt ?? null,
      uptimeSeconds: state?.fresh && snapshot ? (Date.now() - Date.parse(snapshot.startedAt)) / 1000 : null,
      mode: state?.fresh ? snapshot?.mode ?? null : null, dropped: snapshot?.dropped ?? null,
    },
    build: snapshot?.build ?? null,
  };
}

export async function opsAgents({ limit, since }: OpsQuery) {
  const { fresh, snapshot } = await workerState();
  const lastBattle = db.select({ room: battles.room, battle: battles.battle }).from(battles)
    .where(eq(battles.agentId, agents.id)).orderBy(desc(battles.startedAt)).limit(1).as("last_battle");
  const lastError = db.select({ msg: agentLogs.msg, data: agentLogs.data }).from(agentLogs)
    .where(and(eq(agentLogs.agentId, agents.id), inArray(agentLogs.level, ["warn", "error", "fatal"])))
    .orderBy(desc(agentLogs.id)).limit(1).as("last_error");
  const rows = await db.select({
    id: agents.id, name: agents.name, enabled: agents.enabled, status: agents.status, detail: agents.statusDetail,
    room: agents.room, lastSeenAt: agents.lastSeenAt, createdAt: agents.createdAt,
    lastBattle: { room: lastBattle.room, battle: lastBattle.battle }, lastError: { msg: lastError.msg, data: lastError.data },
  }).from(agents).leftJoinLateral(lastBattle, sql`true`).leftJoinLateral(lastError, sql`true`)
    .where(since && gte(agents.createdAt, since)).orderBy(desc(agents.createdAt)).limit(limit);
  return { agents: rows.map(({ lastError, lastBattle, ...row }) => {
    const observed = snapshot?.agents[row.id];
    const runningSince = fresh ? observed?.runningSince ?? null : null;
    const onlineSince = runningSince ? observed?.onlineSince ?? null : null;
    const error = lastError?.data?.err;
    return {
      ...row, running: !!runningSince, online: !!onlineSince, runningSince, onlineSince,
      createdAt: row.createdAt.toISOString(), lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
      lastError: (row.status === "error" ? row.detail : null) ?? observed?.lastError ??
        (typeof error === "string" ? error : lastError?.msg ?? null),
      lastSeat: observed?.lastSeat ?? null, room: row.room ?? observed?.lastSeat?.room ?? lastBattle?.room ?? null,
      battle: lastBattle?.battle ?? null,
    };
  }) };
}

export async function readOpsLogs({ limit, since, level, q, process }: OpsQuery) {
  const cutoff = new Date(Math.max(since?.getTime() ?? 0, Date.now() - 86400000));
  const rows = await db.select().from(opsLogs).where(and(
    gte(opsLogs.time, cutoff),
    level && inArray(opsLogs.level, AGENT_LOG_LEVELS.slice(AGENT_LOG_LEVELS.indexOf(level))),
    process && eq(opsLogs.process, process),
    q ? sql`strpos(lower(${opsLogs.line}), lower(${q})) > 0` : undefined,
  )).orderBy(desc(opsLogs.time), desc(opsLogs.id)).limit(limit);
  return { logs: rows.map((row) => ({ ...row, time: row.time.toISOString() })) };
}
