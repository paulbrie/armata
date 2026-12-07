import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { sampleContext } from "@/lib/armata/fixtures";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { db } = await import("@/lib/db");
const { users } = await import("@/lib/db/schema");
const agentsService = await import("@/services/server/agentsService");
const battlesService = await import("@/services/server/battlesService");

const credential = (n: number) => n.toString(16).padStart(32, "0");

describe("listAgentsInGame (#463: the extension shows the agents of the game on screen)", () => {
  let ana: { sub: string; role: "user" };
  let bob: { sub: string; role: "user" };
  let admin: { sub: string; role: "admin" };
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const rows = await db
      .insert(users)
      .values([{ email: "ana@example.com", status: "approved" }, { email: "bob@example.com", status: "approved" }, { email: "boss@example.com", role: "admin", status: "approved" }])
      .returning({ id: users.id });
    ana = { sub: rows[0]!.id, role: "user" };
    bob = { sub: rows[1]!.id, role: "user" };
    admin = { sub: rows[2]!.id, role: "admin" };
    for (const [owner, name, n] of [[ana, "Claude", 1], [ana, "T7", 2], [ana, "Idle", 3], [bob, "Bob's", 4]] as const) {
      ids[name] = (await agentsService.createAgent(owner, { name, credential: credential(n) })).id;
    }
    // Claude seated in room CNTCSM's lobby; T7 playing battle b-77 of that room; Idle seated elsewhere; Bob's in CNTCSM too
    await agentsService.setAgentStatus(ids.Claude!, { status: "seated", detail: "Seated in room CNTCSM", room: "CNTCSM" });
    await agentsService.setAgentStatus(ids.Idle!, { status: "seated", detail: null, room: "OTHER1" });
    await agentsService.setAgentStatus(ids["Bob's"]!, { status: "seated", detail: null, room: "CNTCSM" });
    await battlesService.startBattle({ agentId: ids.T7!, room: "CNTCSM", battle: "b-77", address: "https://battle.test", playerId: "red-1", api: 1, context: sampleContext() });
  });

  const names = (agents: { name: string }[]) => agents.map((agent) => agent.name);

  it("by room (any case): the viewer's agents seated there, or playing a running battle there", async () => {
    expect(names(await agentsService.listAgentsInGame(ana, { room: "cntcsm" }))).toEqual(["Claude", "T7"]);
  });

  it("by battle id: the agents playing it", async () => {
    expect(names(await agentsService.listAgentsInGame(ana, { battle: "B-77" }))).toEqual(["T7"]);
    expect(await agentsService.listAgentsInGame(ana, { battle: "b-78" })).toEqual([]);
  });

  it("someone else's agents only for an admin; nothing without a place", async () => {
    expect(names(await agentsService.listAgentsInGame(bob, { room: "CNTCSM" }))).toEqual(["Bob's"]);
    expect(names(await agentsService.listAgentsInGame(admin, { room: "CNTCSM" }))).toEqual(["Claude", "T7", "Bob's"]);
    expect(await agentsService.listAgentsInGame(ana, {})).toEqual([]);
  });

  it("a battle that ended no longer counts", async () => {
    const [battle] = await db.query.battles.findMany({ where: (b, { eq }) => eq(b.agentId, ids.T7!) });
    await battlesService.finishBattle(battle!.id, { status: "finished", result: "won", scores: { us: 3, them: 1 } });
    expect(await agentsService.listAgentsInGame(ana, { battle: "b-77" })).toEqual([]);
  });
});
