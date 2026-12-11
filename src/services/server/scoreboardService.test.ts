import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import type { ExposedLiteNetwork } from "@/schemas/api/lite";
import type { NewBattleRow } from "@/lib/db/schema";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { db } = await import("@/lib/db");
const { users, agents, battles, decisions } = await import("@/lib/db/schema");
const scoreboard = await import("@/services/server/scoreboardService");

const group = (patch: Partial<ExposedLiteNetwork>): ExposedLiteNetwork => ({
  id: "11111111-1111-4111-8111-111111111111",
  name: "A",
  generation: 100,
  hidden: 16,
  networks: 9,
  weights: 7500,
  wins: 30,
  maps: 40,
  judged: 100,
  against: null,
  exposedAt: "2026-12-11T10:00:00.000Z",
  trainedBy: null,
  ...patch,
});

describe("pickChampion (#868)", () => {
  it("takes the best record against Armata's AI: its highest level first, then the share won, a tie to the smaller", () => {
    const easy = group({ id: "22222222-2222-4222-8222-222222222222", name: "Easy 10/10", against: { "ai:easy": { wins: 10, maps: 10 } } });
    const hard = group({ id: "33333333-3333-4333-8333-333333333333", name: "Hard 6/10", against: { "ai:hard": { wins: 6, maps: 10 }, "ai:easy": { wins: 10, maps: 10 } } });
    const hardSmall = group({ id: "44444444-4444-4444-8444-444444444444", name: "Hard 6/10 small", weights: 3000, against: { "ai:hard": { wins: 6, maps: 10 } } });
    const sentinel = group({ id: "55555555-5555-4555-8555-555555555555", name: "Sentinel only", against: { sentinel: { wins: 10, maps: 10 } } });
    expect(scoreboard.pickChampion([])).toBeNull();
    expect(scoreboard.pickChampion([sentinel, group({ against: null })])).toBeNull();
    expect(scoreboard.pickChampion([easy, sentinel])).toMatchObject({ name: "Easy 10/10", level: "easy", wins: 10, maps: 10 });
    expect(scoreboard.pickChampion([easy, hard, sentinel])).toMatchObject({ name: "Hard 6/10", level: "hard", wins: 6, maps: 10 });
    expect(scoreboard.pickChampion([easy, hard, hardSmall])).toMatchObject({ name: "Hard 6/10 small", weights: 3000 });
  });
});

describe("claudeRecord (#868)", () => {
  const context = (enemies: (string | null)[], allies = 0) => ({
    players: [
      { relation: "you", controller: "human" },
      ...Array.from({ length: allies }, () => ({ relation: "ally", controller: "human" })),
      ...enemies.map((controller) => ({ relation: "enemy", controller })),
    ],
  });

  beforeAll(async () => {
    const [ana] = await db.insert(users).values({ email: "ana@example.com", status: "approved" }).returning({ id: users.id });
    const [claude, net, ally] = await db
      .insert(agents)
      .values([
        { ownerId: ana!.id, name: "Claude", credential: "a".repeat(32), commander: "claude" },
        { ownerId: ana!.id, name: "Net", credential: "b".repeat(32), commander: "tnn" },
        { ownerId: ana!.id, name: "Claude too", credential: "c".repeat(32), commander: "claude" },
      ])
      .returning({ id: agents.id });
    // each row a game of its own (`b<index>`), but the team game's second Claude agent's
    const base = { room: "R", address: "https://battle.test", playerId: "p1", side: "blue", api: 1 };
    const games: (Omit<NewBattleRow, "battle"> & { battle?: string })[] = [
      // against the built-in AI: won, lost (a team game, two Claude agents allied in it: one game), a draw
      { ...base, agentId: claude!.id, context: context(["active_ai"]), status: "finished", result: "won" },
      { ...base, agentId: claude!.id, context: context(["active_ai", "active_ai"], 1), status: "finished", result: "lost" },
      { ...base, agentId: claude!.id, context: context(["active_ai"]), status: "finished", result: "draw" },
      // left out: a person (or another agent) among the enemies, no result, still running, abandoned
      { ...base, agentId: claude!.id, context: context(["human"]), status: "finished", result: "won" },
      { ...base, agentId: claude!.id, context: context(["active_ai", "human"]), status: "finished", result: "won" },
      { ...base, agentId: claude!.id, context: context(["active_ai"]), status: "finished", result: null },
      { ...base, agentId: claude!.id, context: context(["active_ai"]), status: "running" },
      { ...base, agentId: claude!.id, context: context(["active_ai"]), status: "abandoned" },
      // a battle with no seats known, and one decided by a tiny net, and one switched midway
      { ...base, agentId: claude!.id, context: {}, status: "finished", result: "won" },
      { ...base, agentId: net!.id, context: context(["active_ai"]), status: "finished", result: "won" },
      { ...base, agentId: claude!.id, context: context(["active_ai"]), status: "finished", result: "won" },
      // the team game's other Claude agent (#923)
      { ...base, agentId: ally!.id, context: context(["active_ai", "active_ai"], 1), status: "finished", result: "lost", battle: "b1", playerId: "p2" },
    ];
    const rows = await db
      .insert(battles)
      .values(games.map((row, index) => ({ battle: `b${index}`, ...row })))
      .returning({ id: battles.id });
    const decision = { tick: 1, battleTimeS: 1, phase: "battle", situation: {}, orders: [], outcomes: [] };
    await db.insert(decisions).values([
      { ...decision, battleId: rows[11]!.id, commander: "claude" as const, model: "sonnet", durationMs: 4500 },
      ...rows.slice(0, 9).map((row, index) => ({ ...decision, battleId: row.id, commander: "claude" as const, model: "sonnet", durationMs: 1000 * (index + 1) })),
      { ...decision, battleId: rows[0]!.id, commander: "claude" as const, durationMs: 60_000, error: "The commander failed: timeout" },
      { ...decision, battleId: rows[9]!.id, commander: "tnn" as const, durationMs: 5 },
      { ...decision, battleId: rows[10]!.id, commander: "claude" as const, durationMs: 4000 },
      { ...decision, battleId: rows[10]!.id, commander: "scripted" as const, durationMs: 1 },
    ]);
  });

  it("counts Claude's finished battles against the built-in AI alone, and its decisions' median time (failed ones left out)", async () => {
    // the team game once, though both its Claude agents recorded it (#923)
    expect(await scoreboard.claudeRecord()).toEqual({ games: 3, won: 1, lost: 1, drawn: 1, decisions: 11, medianMs: 4500 });
  });

  it("serves the board: none evaluated, no champion", async () => {
    scoreboard.forgetScoreboard();
    expect(await scoreboard.homeScoreboard()).toMatchObject({ champion: null, claude: { games: 3 } });
  });

  it("reads the board once a minute at most, one reading for the views that come during it (#924)", async () => {
    scoreboard.forgetScoreboard();
    let clock = 1_000;
    const now = () => clock;
    const select = vi.spyOn(db, "select");
    // views at once: one reading (its two queries, the exposed list's one)
    const [first, second] = await Promise.all([scoreboard.homeScoreboard(now), scoreboard.homeScoreboard(now)]);
    expect(second).toBe(first);
    const reads = select.mock.calls.length;
    expect(reads).toBe(3);
    // within the minute: the same board, no query
    clock += scoreboard.SCOREBOARD_TTL_MS - 1;
    expect(await scoreboard.homeScoreboard(now)).toBe(first);
    expect(select).toHaveBeenCalledTimes(reads);
    // a battle more, a minute on: read again
    const [claude] = await db.select({ id: agents.id }).from(agents).limit(1);
    const [battle] = await db
      .insert(battles)
      .values({ agentId: claude!.id, room: "R", battle: "b", address: "https://battle.test", playerId: "p1", side: "blue", api: 1, context: { players: [{ relation: "enemy", controller: "active_ai" }] }, status: "finished", result: "won" })
      .returning({ id: battles.id });
    await db.insert(decisions).values({ battleId: battle!.id, tick: 1, battleTimeS: 1, phase: "battle", situation: {}, orders: [], outcomes: [], commander: "claude", durationMs: 4500 });
    select.mockClear();
    clock += 1;
    expect((await scoreboard.homeScoreboard(now)).claude).toMatchObject({ games: 4, won: 2 });
    expect(select).toHaveBeenCalledTimes(3);
  });

  it("keeps no failed reading: the next view tries again (#924)", async () => {
    scoreboard.forgetScoreboard();
    const select = vi.spyOn(db, "select").mockImplementationOnce(() => {
      throw new Error("database down");
    });
    await expect(scoreboard.homeScoreboard()).rejects.toThrow("database down");
    select.mockRestore();
    expect(await scoreboard.homeScoreboard()).toMatchObject({ champion: null });
  });
});
