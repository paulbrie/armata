import { createHash } from "node:crypto";
import { z } from "zod";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { OpsQuerySchema } from "@/schemas/api/ops";
import { agentDuels, agents, duelSeries, peerKeys, users } from "@/lib/db/schema";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));
const { db } = await import("@/lib/db");
const keys = await import("./opsKeysService");
const peers = await import("./peerService");
const { GET } = await import("@/app/api/ops/route");
const { readOpsLogs, opsAgents, opsStatus } = await import("./opsService");
const { appendOpsLogs, publishWorker } = await import("./opsStoreService");
const { opsDuels, arenaDebug } = await import("./agentDuelsService");

it("migrates additively and defaults existing peer clients to peer scope", async () => {
  const migration = readFileSync(new URL("../../../migrations/0032_familiar_nico_minoru.sql", import.meta.url), "utf8");
  expect(migration).not.toMatch(/\b(drop|rename|truncate|delete|alter column)\b/i);
  const [row] = await db.insert(peerKeys).values({ name: "old", keyHash: "old" }).returning();
  expect(row.scope).toBe("peer");
});

it("aggregates repeated unauthenticated reads across callers", async () => {
  const { logger } = await import("@/lib/logger");
  const spy = vi.spyOn(logger, "warn");
  vi.useFakeTimers();
  try {
    for (let i = 0; i < 10; i++) {
      expect((await GET(new NextRequest("https://local/api/ops"), {})).status).toBe(401);
    }
    expect(spy).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(spy).toHaveBeenLastCalledWith({ count: 9 }, expect.any(String));
  } finally {
    vi.useRealTimers();
    spy.mockRestore();
  }
});

it("checks bearer auth in both directions and revokes independently", async () => {
  const call = (key?: string) => GET(new NextRequest("https://local/api/ops", {
    headers: key ? { authorization: "Bearer " + key } : {},
  }), {});
  expect((await call()).status).toBe(401);
  expect((await call("wrong")).status).toBe(401);
  const peer = await peers.createPeerKey("production");
  expect((await call(peer.key)).status).toBe(403);
  const key = await keys.createOpsKey("production");
  const legacyHash = createHash("sha256").update(key).digest("hex");
  expect(await db.select().from(peerKeys).where(sql`${peerKeys.keyHash} = ${legacyHash}`)).toEqual([]);
  expect(JSON.stringify(await db.select().from(peerKeys))).not.toContain(key);
  await expect(peers.authenticatePeer(new Headers({ "x-api-key": key }))).rejects.toMatchObject({ status: 401 });
  expect((await call(key)).status).toBe(200);
  await keys.revokeOpsKey("production");
  expect((await call(key)).status).toBe(401);
  expect((await call(await keys.createOpsKey("production"))).status).toBe(200);
  expect((await call(key)).status).toBe(401);
  expect((await call(peer.key)).status).toBe(403);
});

it("validates limits and ISO timestamps", () => {
  for (const limit of [0, -1, 201, 1.5]) expect(OpsQuerySchema.safeParse({ limit }).success).toBe(false);
  expect(OpsQuerySchema.safeParse({ since: "yesterday" }).success).toBe(false);
  expect(OpsQuerySchema.parse({ limit: "200", since: "2026-01-01T00:00:00Z" })).toEqual({ limit: 200, since: new Date("2026-01-01") });
});

it("prunes batches by age and count and filters literally across processes", async () => {
  await db.execute(sql`insert into ops_logs(time,process,level,line)
    select now() - interval '1 hour','server','info','line' from generate_series(1,20000)`);
  const now = Date.now();
  await appendOpsLogs([
    { level: "warn", process: "worker", line: "old", time: new Date(0) },
    { level: "error", process: "worker", line: "Duel %", time: new Date(now - 1000) },
    { level: "warn", process: "server", line: "other", time: new Date(now) },
  ], db as never);
  const result = await db.execute(sql`select count(*)::int as n, min(time) > now() - interval '1 day' as fresh from ops_logs`);
  expect(result.rows[0]).toMatchObject({ n: 20000, fresh: true });
  expect((await readOpsLogs({ limit: 1, since: new Date(now) })).logs[0].line).toBe("other");
  expect((await readOpsLogs({ limit: 5, process: "worker", level: "warn", q: "duel %" })).logs).toHaveLength(1);
});

it("includes non-admin failures and the actual backoff, without opening peer access", async () => {
  const [owner] = await db.insert(users).values({ email: "one@example.org" }).returning();
  const ownerId = owner.id;
  const [a, b] = await db.insert(agents).values(["G1", "G2"].map((name) => ({ name, ownerId, credential: name.slice(1).repeat(32) }))).returning();
  const [series] = await db.insert(duelSeries).values({ ownerId, firstAgentId: a.id, secondAgentId: b.id }).returning();
  await db.insert(agentDuels).values([1, 2].map(() => ({
    ownerId, seriesId: series.id, blueAgentId: a.id, redAgentId: b.id, arena: true, status: "failed" as const, finishedAt: new Date(),
    trace: [{ at: new Date().toISOString(), line: "host ready" }], detail: "Bearer hidden",
  })));
  expect((await opsDuels({ limit: 1 })).series[0]).toMatchObject({ failuresCounted: 2, pauseMs: 60_000, failed: 2 });
  const { GET: duels } = await import("@/app/api/ops/duels/route");
  const response = await duels(await authorized("duels", "duel-reader"), {});
  expect((await response.json()).duels[0]).toMatchObject({ seriesId: series.id, trace: [{ line: "host ready" }], detail: "[REDACTED]" });
  expect(await arenaDebug()).toEqual([]);
  expect((await opsAgents({ limit: 10 })).agents).toHaveLength(2);
  expect(await opsStatus()).toMatchObject({ databaseHealthy: true, worker: { fresh: false } });
});

it("reports live worker state, retains the last game build and redacts route output", async () => {
  const startedAt = new Date().toISOString();
  const build = { at: startedAt, value: "game-build" };
  const state = { startedAt, mode: "registered", agents: {}, dropped: 4 };
  await publishWorker({ ...state, build }, db as never);
  await publishWorker({ ...state, build: null }, db as never);
  const key = await keys.createOpsKey("status-reader");
  const { GET: status } = await import("@/app/api/ops/status/route");
  const response = await status(new NextRequest("https://local/api/ops/status", {
    headers: { authorization: "Bearer " + key },
  }), {});
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toMatchObject({ build, worker: { mode: "registered", fresh: true, dropped: 4 } });
  expect(Object.values(body.env).every((flag) => typeof flag === "boolean")).toBe(true);
  expect(JSON.stringify(body)).not.toContain(key);
});

it("redacts nested, stored log text on read and audits only the reader and route", async () => {
  const { logger } = await import("@/lib/logger");
  const { GET: logs } = await import("@/app/api/ops/logs/route");
  const key = await keys.createOpsKey("log-reader");
  const audit = vi.spyOn(logger, "info");
  const phrase = "distinctive-search";
  await appendOpsLogs([{ time: new Date(), level: "warn", process: "worker", line: phrase + " Bearer hidden" }], db as never);
  const response = await logs(new NextRequest("https://local/api/ops/logs?q=" + phrase, {
    headers: { authorization: "Bearer " + key },
  }), {});
  expect(response.status).toBe(200);
  const body = await response.text();
  expect(body).toContain(phrase);
  expect(body).not.toContain("hidden");
  expect(audit).toHaveBeenCalledWith(expect.objectContaining({ audit: true, who: "ops:log-reader", route: "/api/ops/logs" }), "ops.read");
  expect(JSON.stringify(audit.mock.calls)).not.toContain(phrase);
  expect(JSON.stringify(audit.mock.calls)).not.toContain(key);
});

async function authorized(path: string, name: string) {
  return new NextRequest("https://local/api/ops/" + path, {
    headers: { authorization: "Bearer " + await keys.createOpsKey(name) },
  });
}

it("preserves messages through pino, sink, Postgres and authenticated JSON reads", async () => {
  const { buildLogger } = await import("@/lib/logger");
  const { createOpsSink } = await import("@/lib/ops/sink");
  const { GET: logs } = await import("@/app/api/ops/logs/route");
  const sink = createOpsSink((rows) => appendOpsLogs(rows, db as never));
  buildLogger({ level: "info" }, sink).warn({ session: "hidden" }, "session break_point");
  await sink.flush();
  const query = { limit: 1, q: "break_point" };
  expect((await readOpsLogs(query)).logs[0].line).not.toContain("hidden");
  const response = await logs(await authorized("logs?q=break_point", "pipeline"), {});
  expect(JSON.parse((await response.json()).logs[0].line)).toMatchObject({
    session: "[REDACTED]", msg: "session break_point",
  });
});

it("reports only error names and schema paths for unexpected failures", async () => {
  const { opsRoute } = await import("@/lib/api/ops");
  const { logger } = await import("@/lib/logger");
  const request = await authorized("status", "errors");
  const spy = vi.spyOn(logger, "error");
  for (const read of [async () => ({ count: "hidden" }), async () => { throw new Error("hidden"); }]) {
    const route = opsRoute("/api/ops/status", z.object({ count: z.number() }), read);
    expect((await route(request, {})).status).toBe(503);
  }
  expect(spy.mock.calls.map(([fields]) => fields)).toMatchObject([{ name: "ZodError", paths: [["count"]] }, { name: "Error" }]);
  expect(JSON.stringify(spy.mock.calls)).not.toContain("hidden");
  spy.mockRestore();
});
