import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { trainingBattles } from "@/lib/db/schema";
import { withAuditLog } from "@/lib/audit";
import type { SessionClaims } from "@/schemas/common/auth";

/**
 * Training battles played, for the home page's count: each training tab adds the battles of its generations (training's
 * and the evaluation's) under its person, a row a day each; the count before it began is a row with no person
 * (`migrations/0021_training_battles_seed.sql`). The total is everyone's.
 */

type Viewer = Pick<SessionClaims, "sub">;

/** Adds a tab's latest battles to its person's count of the day. */
export const addTrainingBattles = withAuditLog(
  "training.battles.add",
  async (viewer: Viewer, battles: number): Promise<void> => {
    await db
      .insert(trainingBattles)
      .values({ userId: viewer.sub, battles })
      .onConflictDoUpdate({ target: [trainingBattles.userId, trainingBattles.day], set: { battles: sql`${trainingBattles.battles} + excluded.battles` } });
  },
  { describe: ([viewer, battles]) => ({ userId: viewer.sub, battles }) },
);

/** Every training battle counted (the count before it began included). */
export async function trainingBattlesTotal(): Promise<number> {
  const [row] = await db.select({ total: sql<number>`coalesce(sum(${trainingBattles.battles}), 0)`.mapWith(Number) }).from(trainingBattles);
  return row?.total ?? 0;
}
