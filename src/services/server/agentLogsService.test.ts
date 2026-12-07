import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { db } = await import("@/lib/db");
const { users, agentLogs } = await import("@/lib/db/schema");
const agentsService = await import("@/services/server/agentsService");
const { appendAgentLogs, getAgentLogs, pruneAgentLogs, AGENT_LOG_PAGE } = await import("@/services/server/agentLogsService");

const line = (agentId: string, msg: string, createdAt = new Date(), data: Record<string, unknown> = {}) =>
  ({ agentId, level: "info" as const, msg, data, createdAt });

describe("agentLogsService: an agent's own log, live on its page (#448)", () => {
  let ana: { sub: string; role: "user" };
  let bob: { sub: string; role: "user" };
  let admin: { sub: string; role: "admin" };
  let agentId: string;

  beforeAll(async () => {
    const rows = await db
      .insert(users)
      .values([{ email: "ana@example.com", status: "approved" }, { email: "bob@example.com", status: "approved" }, { email: "boss@example.com", role: "admin", status: "approved" }])
      .returning({ id: users.id });
    ana = { sub: rows[0]!.id, role: "user" };
    bob = { sub: rows[1]!.id, role: "user" };
    admin = { sub: rows[2]!.id, role: "admin" };
    agentId = (await agentsService.createAgent(ana, { name: "Claude", credential: "0123456789abcdef0123456789abcdef" })).id;
  });

  it("shows the owner (and an admin) the agent and its lines, oldest first; then what came after", async () => {
    await appendAgentLogs([line(agentId, "seated", new Date(), { room: "R1" }), line(agentId, "battle started", new Date(), { room: "R1", battle: "b-1" })]);
    const first = await getAgentLogs(ana, agentId, {});
    expect(first.agent).toMatchObject({ id: agentId, name: "Claude" });
    expect(first.lines.map((l) => [l.msg, l.data])).toEqual([
      ["seated", { room: "R1" }],
      ["battle started", { room: "R1", battle: "b-1" }],
    ]);
    expect((await getAgentLogs(admin, agentId, {})).lines).toHaveLength(2);

    await appendAgentLogs([{ ...line(agentId, "decided", new Date(), { tick: 40, orders: 3 }), level: "warn" }]);
    const next = await getAgentLogs(ana, agentId, { after: first.lines[1]!.id });
    expect(next.lines).toEqual([expect.objectContaining({ level: "warn", msg: "decided", data: { tick: 40, orders: 3 } })]);
    expect((await getAgentLogs(ana, agentId, { after: next.lines[0]!.id })).lines).toEqual([]);
  });

  it("is nobody else's: another user gets a 404", async () => {
    await expect(getAgentLogs(bob, agentId, {})).rejects.toThrow(/not found/i);
  });

  it("a first look is the latest page of lines", async () => {
    const other = (await agentsService.createAgent(ana, { name: "Chatty", credential: "1123456789abcdef0123456789abcdef" })).id;
    await appendAgentLogs(Array.from({ length: AGENT_LOG_PAGE + 20 }, (_, k) => line(other, `line ${k}`)));
    const { lines } = await getAgentLogs(ana, other, {});
    expect(lines).toHaveLength(AGENT_LOG_PAGE);
    expect(lines.at(0)!.msg).toBe("line 20");
    expect(lines.at(-1)!.msg).toBe(`line ${AGENT_LOG_PAGE + 19}`);
  });

  it("keeps the other agents' lines when one was deleted while its lines waited", async () => {
    const gone = (await agentsService.createAgent(ana, { name: "Gone", credential: "2223456789abcdef0123456789abcdef" })).id;
    await agentsService.deleteAgent(ana, gone);
    await appendAgentLogs([line(gone, "lost"), line(agentId, "kept")]);
    expect((await getAgentLogs(ana, agentId, {})).lines.at(-1)!.msg).toBe("kept");
  });

  it("prunes what's older than the window", async () => {
    await appendAgentLogs([line(agentId, "old", new Date(Date.now() - 2 * 24 * 3600_000))]);
    const before = (await db.select().from(agentLogs)).length;
    expect(await pruneAgentLogs(new Date(Date.now() - 24 * 3600_000))).toBe(1);
    expect((await db.select().from(agentLogs)).length).toBe(before - 1);
  });
});
