import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { ACTIVE_DUELS_MAX } from "@/schemas/entities/duel";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { db } = await import("@/lib/db");
const { agentDuels, agents, battles, users } = await import("@/lib/db/schema");
const { eq, inArray } = await import("drizzle-orm");
const duels = await import("@/services/server/agentDuelsService");

const hex = (digit: string) => digit.repeat(32);

describe("agentDuelsService", () => {
  let ana: { sub: string; role: "user" };
  let bob: { sub: string; role: "user" };
  let blue: string;
  let red: string;
  let off: string;
  let bobs: string;

  beforeAll(async () => {
    const people = await db
      .insert(users)
      .values([{ email: "ana@example.com", status: "approved" }, { email: "bob@example.com", status: "approved" }])
      .returning({ id: users.id });
    ana = { sub: people[0]!.id, role: "user" };
    bob = { sub: people[1]!.id, role: "user" };
    const rows = await db
      .insert(agents)
      .values([
        { ownerId: ana.sub, name: "Bluey", credential: hex("1") },
        { ownerId: ana.sub, name: "Reddy", credential: hex("2") },
        { ownerId: ana.sub, name: "Asleep", credential: hex("3"), enabled: false },
        { ownerId: bob.sub, name: "Bob's", credential: hex("4") },
      ])
      .returning({ id: agents.id });
    [blue, red, off, bobs] = rows.map((row) => row.id) as [string, string, string, string];
  });

  it("asks for a duel between two of the person's enabled agents, and lists it with their names", async () => {
    const duel = await duels.createDuel(ana, { blueAgentId: blue, redAgentId: red });
    expect(duel).toMatchObject({
      status: "queued",
      blue: { agentId: blue, name: "Bluey", battleId: null },
      red: { agentId: red, name: "Reddy", battleId: null },
      room: null,
      battle: null,
      winner: null,
      startedAt: null,
    });
    expect(JSON.stringify(duel)).not.toContain(hex("1"));
    expect((await duels.listDuels(ana)).map((d) => d.id)).toEqual([duel.id]);
    expect(await duels.listDuels(bob)).toEqual([]);
  });

  it("refuses the same agent twice, another's agent, a disabled one, and too many at once", async () => {
    await expect(duels.createDuel(ana, { blueAgentId: blue, redAgentId: blue })).rejects.toThrow();
    await expect(duels.createDuel(ana, { blueAgentId: blue, redAgentId: bobs })).rejects.toBeInstanceOf(NotFoundError);
    // an admin: any agents, as the agents list shows them (the duel is the admin's own)
    const admin = { sub: bob.sub, role: "admin" as const };
    const byAdmin = await duels.createDuel(admin, { blueAgentId: blue, redAgentId: bobs });
    expect(byAdmin).toMatchObject({ status: "queued" });
    expect((await duels.listDuels(admin)).map((duel) => duel.id)).toContain(byAdmin.id);
    // (out of the queue: the tests after it count the queued ones)
    await duels.markDuel(byAdmin.id, { status: "failed", detail: "test" });
    await expect(duels.createDuel(ana, { blueAgentId: off, redAgentId: red })).rejects.toBeInstanceOf(ValidationError);
    for (let k = 1; k < ACTIVE_DUELS_MAX; k += 1) await duels.createDuel(ana, { blueAgentId: red, redAgentId: blue });
    await expect(duels.createDuel(ana, { blueAgentId: blue, redAgentId: red })).rejects.toBeInstanceOf(ConflictError);
  });

  it("hands the worker the oldest queued duel once, with both credentials", async () => {
    const [oldest] = (await duels.listDuels(ana)).slice(-1);
    const claimed = await duels.claimNextDuel();
    expect(claimed).toEqual({
      id: oldest!.id,
      blue: { agentId: blue, name: "Bluey", credential: hex("1") },
      red: { agentId: red, name: "Reddy", credential: hex("2") },
      // #945: every duel an arena (a public room the host watches), one alone at 1×
      arena: { speed: 1 },
    });
    const next = await duels.claimNextDuel();
    expect(next?.id).not.toBe(oldest!.id);
    const [row] = await db.select().from(agentDuels).where(eq(agentDuels.id, oldest!.id));
    expect(row).toMatchObject({ status: "hosting" });
    expect(row!.startedAt).toBeInstanceOf(Date);
  });

  it("records the worker's word, reads the end and the winner from the agents' own battles", async () => {
    const [oldest] = (await duels.listDuels(ana)).slice(-1);
    const id = oldest!.id;
    await duels.markDuel(id, { status: "hosting", room: "ABC" });
    await duels.markDuel(id, { status: "playing", room: "ABC", battle: "b1" });
    expect(await duels.duelBattleOver("b1", [blue, red])).toBe(false);

    const battle = { room: "ABC", battle: "b1", address: "https://battle.test", api: 1, context: {} };
    const [blueBattle, redBattle] = await db
      .insert(battles)
      .values([
        { ...battle, agentId: blue, playerId: "p1", side: "blue" },
        { ...battle, agentId: red, playerId: "p2", side: "red" },
      ])
      .returning({ id: battles.id });
    expect(await duels.duelBattleOver("b1", [blue, red])).toBe(false);
    await db.update(battles).set({ status: "finished", result: "lost" }).where(eq(battles.id, redBattle!.id));
    expect(await duels.duelBattleOver("b1", [blue, red])).toBe(true);

    await duels.markDuel(id, { status: "done", detail: "Battle over" });
    const duel = (await duels.listDuels(ana)).find((d) => d.id === id);
    expect(duel).toMatchObject({
      status: "done",
      room: "ABC",
      battle: "b1",
      detail: "Battle over",
      winner: "blue",
      blue: { battleId: blueBattle!.id },
      red: { battleId: redBattle!.id },
    });
    expect(duel!.finishedAt).not.toBeNull();
  });

  it("fails the duels a stopped worker was hosting", async () => {
    const hosting = (await duels.listDuels(ana)).filter((d) => d.status === "hosting").map((d) => d.id);
    expect(hosting.length).toBe(1);
    expect(await duels.failInterruptedDuels("The agent worker restarted")).toBe(1);
    const rows = await db.select().from(agentDuels).where(inArray(agentDuels.id, hosting));
    expect(rows.map((row) => [row.status, row.detail])).toEqual([["failed", "The agent worker restarted"]]);
  });

  it("goes when an agent of it goes", async () => {
    await db.delete(agents).where(eq(agents.id, blue));
    expect(await duels.listDuels(ana)).toEqual([]);
  });
});
