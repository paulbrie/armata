import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { ConflictError } from "@/lib/errors";
import { ACTIVE_SERIES_MAX, seriesMapSize } from "@/schemas/entities/duel";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { db } = await import("@/lib/db");
const { agentDuels, agents, battles, duelSeries, users } = await import("@/lib/db/schema");
const { eq } = await import("drizzle-orm");
const duels = await import("@/services/server/agentDuelsService");

const hex = (digit: string) => digit.repeat(32);
/** a moment past the pause between a series' duels */
const later = (ms = duels.SERIES_PAUSE_MS + 1000) => new Date(Date.now() + ms);

/** a duel the worker hosted to its end: claimed, played as `battle`, each agent's record of it, done */
async function play(duelId: string, battle: string, blueResult: string, redResult: string) {
  const [duel] = await db.select().from(agentDuels).where(eq(agentDuels.id, duelId));
  await duels.markDuel(duelId, { status: "playing", room: "ARENA1", battle });
  const record = (agentId: string, result: string, side: string) => ({ agentId, room: "ARENA1", battle, address: "https://b.test", playerId: `${side}-1`, side, api: 1, context: {}, status: "finished" as const, result });
  await db.insert(battles).values([record(duel!.blueAgentId, blueResult, "blue"), record(duel!.redAgentId, redResult, "red")]);
  await duels.markDuel(duelId, { status: "done", detail: "Battle over", summary: [{ seat: "s1", kind: "bot", kills: 2 }] });
}

describe("duel series (#945: two agents fighting again and again in arenas)", () => {
  let owner: { sub: string; role: "admin" };
  let g1: string;
  let g2: string;

  beforeAll(async () => {
    // (an admin's series: the only kind the public home page shows)
    const [person] = await db.insert(users).values({ email: "owner@example.com", status: "approved", role: "admin" }).returning({ id: users.id });
    owner = { sub: person!.id, role: "admin" };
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

    // its agents' runners finish first: a pause, then the next, G2 on Blue
    expect(await duels.queueSeriesDuels()).toBe(0);
    expect(await duels.queueSeriesDuels(later())).toBe(1);
    const second = await duels.claimNextDuel();
    expect(second).toMatchObject({ blue: { name: "G2" }, red: { name: "G1" }, arena: { speed: 8 } });
    await play(second!.id, "b2", "won", "lost");
    expect(await duels.queueSeriesDuels(later())).toBe(1);
    const third = await duels.claimNextDuel();
    expect(third).toMatchObject({ blue: { name: "G1" } });
    await play(third!.id, "b3", "draw", "draw");
    // G1 restarted during b1: an older, abandoned record of it too, counted once all the same
    await db.insert(battles).values({ agentId: g1, room: "ARENA1", battle: "b1", address: "https://b.test", playerId: "blue-1", side: "blue", api: 1, context: {}, status: "abandoned", result: null, startedAt: new Date(Date.now() - 3_600_000) });
    expect(await duels.queueSeriesDuels(later())).toBe(1);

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
    expect(await duels.queueSeriesDuels(later())).toBe(0);
    for (let k = 0; k < ACTIVE_SERIES_MAX; k += 1) {
      const duel = await duels.createDuel(owner, { blueAgentId: g1, redAgentId: g2, series: { speed: 4 } });
      await duels.markDuel(duel.id, { status: "failed", detail: "test" });
    }
    await expect(duels.createDuel(owner, { blueAgentId: g1, redAgentId: g2, series: { speed: 4 } })).rejects.toBeInstanceOf(ConflictError);
    // a stranger can't stop it
    const [mine] = await duels.listSeries(owner);
    await expect(duels.stopSeries({ sub: crypto.randomUUID(), role: "user" }, mine!.id)).rejects.toThrow();
  });

  it("waits longer after failures, doubling, so a series that can't play doesn't fill the table", () => {
    expect(duels.seriesPauseMs(["done", "failed"])).toBe(duels.SERIES_PAUSE_MS);
    expect(duels.seriesPauseMs(["failed", "done"])).toBe(duels.SERIES_RETRY_MS);
    expect(duels.seriesPauseMs(["failed", "failed", "failed"])).toBe(Math.min(duels.SERIES_RETRY_MAX_MS, duels.SERIES_RETRY_MS * 4));
    expect(duels.seriesPauseMs(Array(5).fill("failed"))).toBe(duels.SERIES_RETRY_MAX_MS);
  });

  it("shows no one else's series on the home page", async () => {
    const [someone] = await db.insert(users).values({ email: "someone@example.com", status: "approved" }).returning({ id: users.id });
    const theirs = await db
      .insert(agents)
      .values([
        { ownerId: someone!.id, name: "Rude name 1", credential: hex("c") },
        { ownerId: someone!.id, name: "Rude name 2", credential: hex("d") },
      ])
      .returning({ id: agents.id });
    await duels.createDuel({ sub: someone!.id, role: "user" }, { blueAgentId: theirs[0]!.id, redAgentId: theirs[1]!.id, series: { speed: 8 } });
    expect(JSON.stringify(await duels.publicArena())).not.toContain("Rude");
  });
});

describe("a series' sides and maps (#965: G2 always Blue, small, medium and large maps in turn)", () => {
  it("keeps Blue on Blue when asked, rotates the map sizes, and asks the room for each", async () => {
    // (the series and duels above out of the way: the worker claims the oldest)
    await db.update(duelSeries).set({ active: false });
    await db.update(agentDuels).set({ status: "failed" }).where(eq(agentDuels.status, "queued"));
    const [person] = await db.insert(users).values({ email: "rotate@example.com", status: "approved", role: "admin" }).returning({ id: users.id });
    const owner = { sub: person!.id, role: "admin" as const };
    const [g1, g2] = (
      await db
        .insert(agents)
        .values([
          { ownerId: owner.sub, name: "G1", credential: hex("e") },
          { ownerId: owner.sub, name: "G2", credential: hex("f") },
        ])
        .returning({ id: agents.id })
    ).map((row) => row.id) as [string, string];
    const first = await duels.createDuel(owner, { blueAgentId: g2, redAgentId: g1, series: { speed: 8, swap: false, maps: "rotate" } });
    expect(first.mapSize).toBe("small");
    const hosted: { blue: string; size: string | undefined }[] = [];
    let duel = await duels.claimNextDuel();
    for (let k = 0; k < 4; k += 1) {
      hosted.push({ blue: duel!.blue.name, size: duel!.mapSize });
      await play(duel!.id, `r${k}`, "won", "lost");
      expect(await duels.queueSeriesDuels(later())).toBe(1);
      duel = await duels.claimNextDuel();
    }
    expect(hosted).toEqual([
      { blue: "G2", size: "small" },
      { blue: "G2", size: "medium" },
      { blue: "G2", size: "large" },
      { blue: "G2", size: "small" },
    ]);
    const [series] = await duels.listSeries(owner);
    expect(series).toMatchObject({ swap: false, maps: "rotate", first: { name: "G2" }, wins: { first: 4, second: 0 }, current: { status: "hosting", firstBlue: true, mapSize: "medium" } });
    expect(series!.recent.map((result) => result.mapSize)).toEqual(["small", "large", "medium", "small"]);
  });

  it("plays every duel on one size when one is picked, and Armata's default for a duel alone", async () => {
    expect(seriesMapSize("large", 0)).toBe("large");
    expect(seriesMapSize("large", 7)).toBe("large");
    expect([0, 1, 2, 3, 4, 5].map((played) => seriesMapSize("rotate", played))).toEqual(["small", "medium", "large", "small", "medium", "large"]);
    const [person] = await db.insert(users).values({ email: "alone@example.com", status: "approved" }).returning({ id: users.id });
    const [a, b] = (
      await db
        .insert(agents)
        .values([
          { ownerId: person!.id, name: "A", credential: hex("1") },
          { ownerId: person!.id, name: "B", credential: hex("2") },
        ])
        .returning({ id: agents.id })
    ).map((row) => row.id) as [string, string];
    const alone = await duels.createDuel({ sub: person!.id, role: "user" }, { blueAgentId: a, redAgentId: b });
    expect(alone.mapSize).toBeNull();
  });
});
