import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ConflictError } from "@/lib/errors";
import { ACTIVE_SERIES_MAX } from "@/schemas/entities/duel";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { db } = await import("@/lib/db");
const { agentDuels, agents, battles, users } = await import("@/lib/db/schema");
const { eq } = await import("drizzle-orm");
const duels = await import("@/services/server/agentDuelsService");

const hex = (digit: string) => digit.repeat(32);

/** a duel the worker hosted to its end: claimed, played as `battle`, each agent's record of it, done */
async function play(duelId: string, battle: string, blueResult: string, redResult: string) {
  const [duel] = await db.select().from(agentDuels).where(eq(agentDuels.id, duelId));
  await duels.markDuel(duelId, { status: "playing", room: "ARENA1", battle });
  const record = (agentId: string, result: string, side: string) => ({ agentId, room: "ARENA1", battle, address: "https://b.test", playerId: `${side}-1`, side, api: 1, context: {}, status: "finished" as const, result });
  await db.insert(battles).values([record(duel!.blueAgentId, blueResult, "blue"), record(duel!.redAgentId, redResult, "red")]);
  await duels.markDuel(duelId, { status: "done", detail: "Battle over", summary: [{ seat: "s1", kind: "bot", kills: 2 }] });
}

describe("duel series (#945: two agents fighting again and again in arenas)", () => {
  let owner: { sub: string; role: "user" };
  let g1: string;
  let g2: string;

  beforeAll(async () => {
    const [person] = await db.insert(users).values({ email: "owner@example.com", status: "approved" }).returning({ id: users.id });
    owner = { sub: person!.id, role: "user" };
    const rows = await db
      .insert(agents)
      .values([
        { ownerId: owner.sub, name: "G1", credential: hex("a") },
        { ownerId: owner.sub, name: "G2", credential: hex("b") },
      ])
      .returning({ id: agents.id });
    [g1, g2] = rows.map((row) => row.id) as [string, string];
  });

  it("starts with an arena duel, queues the next one as each ends with sides swapped, and keeps the score", async () => {
    expect(await duels.publicArena()).toBeNull();
    const first = await duels.createDuel(owner, { blueAgentId: g1, redAgentId: g2, series: { speed: 8 } });
    // nothing more while one waits
    expect(await duels.queueSeriesDuels()).toBe(0);
    const claimed = await duels.claimNextDuel();
    expect(claimed).toMatchObject({ id: first.id, blue: { name: "G1" }, red: { name: "G2" }, arena: { speed: 8 } });
    await play(first.id, "b1", "won", "lost");

    // the next: G2 on Blue
    expect(await duels.queueSeriesDuels()).toBe(1);
    const second = await duels.claimNextDuel();
    expect(second).toMatchObject({ blue: { name: "G2" }, red: { name: "G1" }, arena: { speed: 8 } });
    await play(second!.id, "b2", "won", "lost");
    expect(await duels.queueSeriesDuels()).toBe(1);
    const third = await duels.claimNextDuel();
    expect(third).toMatchObject({ blue: { name: "G1" } });
    await play(third!.id, "b3", "draw", "draw");
    expect(await duels.queueSeriesDuels()).toBe(1);

    const arena = await duels.publicArena();
    expect(arena).toMatchObject({ active: true, speed: 8, first: { name: "G1" }, second: { name: "G2" }, wins: { first: 1, second: 1 }, draws: 1, failed: 0, current: { status: "queued", firstBlue: false } });
    expect(arena!.recent.map((result) => result.winner)).toEqual(["draw", "second", "first"]);
    expect(JSON.stringify(arena)).not.toContain(g1);
    const [summary] = await db.select({ summary: agentDuels.summary }).from(agentDuels).where(eq(agentDuels.id, first.id));
    expect(summary!.summary).toEqual([{ seat: "s1", kind: "bot", kills: 2 }]);
  });

  it("stops a series (its waiting duel dropped), and keeps at most a few going", async () => {
    const [series] = await duels.listSeries(owner);
    const stopped = await duels.stopSeries(owner, series!.id);
    expect(stopped).toMatchObject({ active: false, current: null });
    expect(await duels.queueSeriesDuels()).toBe(0);
    for (let k = 0; k < ACTIVE_SERIES_MAX; k += 1) {
      const duel = await duels.createDuel(owner, { blueAgentId: g1, redAgentId: g2, series: { speed: 4 } });
      await duels.markDuel(duel.id, { status: "failed", detail: "test" });
    }
    await expect(duels.createDuel(owner, { blueAgentId: g1, redAgentId: g2, series: { speed: 4 } })).rejects.toBeInstanceOf(ConflictError);
    // a stranger can't stop it
    const [mine] = await duels.listSeries(owner);
    await expect(duels.stopSeries({ sub: crypto.randomUUID(), role: "user" }, mine!.id)).rejects.toThrow();
  });
});
