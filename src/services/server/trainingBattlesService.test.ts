import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/pglite";
import { DEFAULT_CONFIG, DEFAULT_REWARDS } from "@/lib/lite/defaults";
import { LITE_SAVE_VERSION, type LiteSave } from "@/schemas/entities/lite";

vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));

const { db } = await import("@/lib/db");
const { users, liteNetworks, trainingBattles } = await import("@/lib/db/schema");
const battles = await import("@/services/server/trainingBattlesService");

const line = (generation: number, meanReward: number, extra: Record<string, unknown> = {}) => ({
  generation,
  meanReward,
  evalReward: 2,
  commanderReward: 3,
  scoreBlue: 100,
  scoreRed: 50,
  zonesBlue: 2,
  zonesRed: 1,
  aliveBlue: 6,
  aliveRed: 3,
  wins: 2,
  maps: 40,
  slots: [],
  ms: 500,
  ...extra,
});

const save = (population: number, history: ReturnType<typeof line>[]): LiteSave =>
  ({ version: LITE_SAVE_VERSION, config: { ...DEFAULT_CONFIG, population }, rewards: DEFAULT_REWARDS, generation: history.length, slots: [], history }) as LiteSave;

let alice: string;
let bob: string;

beforeAll(async () => {
  const rows = await db.insert(users).values([{ email: "alice@example.com" }, { email: "bob@example.com" }]).returning({ id: users.id });
  [alice, bob] = rows.map((row) => row.id) as [string, string];
});

describe("trainingBattlesService (the home page's count)", () => {
  it("adds each tab's battles to its person's count of the day, and totals everyone's", async () => {
    const before = await battles.trainingBattlesTotal();
    await battles.addTrainingBattles({ sub: alice }, 36);
    await battles.addTrainingBattles({ sub: alice }, 76);
    await battles.addTrainingBattles({ sub: bob }, 10);
    expect(await battles.trainingBattlesTotal()).toBe(before + 122);
    // a row a person a day
    const rows = await db.select().from(trainingBattles).where(sql`${trainingBattles.userId} = ${alice}`);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.battles).toBe(112);
  });

  it("starts from the battles in the charts kept in the saves, each training's line counted once", async () => {
    // one training saved twice (the same lines), another apart; 36 battles a generation, 40 maps when judged
    const first = [line(1, 0.5), line(2, 0.7, { judged: 1 }), line(3, 0.9)];
    await db.insert(liteNetworks).values([
      { ownerId: alice, name: "A.2", generation: 2, hidden: 16, save: save(36, first.slice(0, 2)) },
      { ownerId: alice, name: "A.3", generation: 3, hidden: 16, save: save(36, first) },
      { ownerId: bob, name: "B.1", generation: 1, hidden: 16, save: save(24, [line(1, 0.123)]) },
    ]);
    await db.delete(trainingBattles);
    await db.execute(sql.raw(readFileSync("migrations/0021_training_battles_seed.sql", "utf8")));
    // A: (36 + 40) + 36 + (36 + 40) = 188; B: 24 + 40 = 64
    expect(await battles.trainingBattlesTotal()).toBe(252);
    const [seed] = await db.select().from(trainingBattles);
    expect(seed!.userId).toBeNull();
  });
});
