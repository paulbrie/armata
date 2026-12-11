import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { battles, decisions } from "@/lib/db/schema";
import { listExposedLiteNetworks } from "@/services/server/liteNetworksService";
import { AI_LEVELS, ScoreboardResponseSchema, type AiLevel, type ScoreboardChampion, type ScoreboardClaude, type ScoreboardResponse } from "@/schemas/api/scoreboard";
import type { ExposedLiteNetwork } from "@/schemas/api/lite";

/**
 * #868, the home page's scoreboard, to anyone: measured numbers only. The small side is a battlegroup shown on
 * /networks, by its last evaluation against Armata's AI; Claude's side its battles against Armata's built-in AI, as
 * totals (no decisions, no one's name), and how long its decisions take.
 */

/** A battlegroup's record against Armata's AI: at the highest level it was evaluated against (none: never). */
function recordAgainstAi(group: ExposedLiteNetwork): { level: AiLevel; wins: number; maps: number } | null {
  for (const level of [...AI_LEVELS].reverse()) {
    const tally = group.against?.[`ai:${level}`];
    if (tally && tally.maps > 0) return { level, wins: tally.wins, maps: tally.maps };
  }
  return null;
}

/**
 * The champion: the best last evaluation against Armata's AI (its highest level first, then the share of maps won, then
 * more maps), a tie to the smaller (fewer weights), then the one shown first. None evaluated against the AI: null.
 */
export function pickChampion(groups: readonly ExposedLiteNetwork[]): ScoreboardChampion | null {
  const ranked = groups
    .map((group) => ({ group, record: recordAgainstAi(group) }))
    .filter((entry): entry is { group: ExposedLiteNetwork; record: NonNullable<ReturnType<typeof recordAgainstAi>> } => entry.record !== null)
    .sort(
      (a, b) =>
        AI_LEVELS.indexOf(b.record.level) - AI_LEVELS.indexOf(a.record.level) ||
        b.record.wins / b.record.maps - a.record.wins / a.record.maps ||
        b.record.maps - a.record.maps ||
        a.group.weights - b.group.weights,
    );
  const best = ranked[0];
  if (!best) return null;
  const { group, record } = best;
  return {
    id: group.id,
    name: group.name,
    trainedBy: group.trainedBy,
    networks: group.networks,
    weights: group.weights,
    hidden: group.hidden,
    generation: group.generation,
    level: record.level,
    wins: record.wins,
    maps: record.maps,
    judged: group.judged,
  };
}

// a battle's seats (the briefing's, kept in its context): an enemy not played by Armata's built-in AI, and any enemy
const players = sql`jsonb_array_elements(${battles.context}->'players')`;
const enemyNotAi = sql`exists (select 1 from ${players} p where p->>'relation' = 'enemy' and p->>'controller' is distinct from 'active_ai')`;
const anyEnemy = sql`exists (select 1 from ${players} p where p->>'relation' = 'enemy')`;
// Claude's battles: decided by Claude, by no other commander
const byClaude = sql`exists (select 1 from ${decisions} d where d.battle_id = ${battles.id} and d.commander = 'claude')
  and not exists (select 1 from ${decisions} d where d.battle_id = ${battles.id} and d.commander <> 'claude')`;

/** Claude's finished battles against Armata's built-in AI alone (every enemy seat its), and its decisions' median time. */
export async function claudeRecord(): Promise<ScoreboardClaude> {
  const [games] = await db
    .select({
      won: sql<number>`count(*) filter (where ${battles.result} = 'won')`.mapWith(Number),
      lost: sql<number>`count(*) filter (where ${battles.result} = 'lost')`.mapWith(Number),
      drawn: sql<number>`count(*) filter (where ${battles.result} = 'draw')`.mapWith(Number),
    })
    .from(battles)
    .where(and(eq(battles.status, "finished"), sql`${battles.result} in ('won', 'lost', 'draw')`, anyEnemy, sql`not ${enemyNotAi}`, byClaude));
  const [timing] = await db
    .select({
      decisions: sql<number>`count(*)`.mapWith(Number),
      medianMs: sql<number | null>`percentile_cont(0.5) within group (order by ${decisions.durationMs})`,
    })
    .from(decisions)
    .where(and(eq(decisions.commander, "claude"), isNull(decisions.error)));
  const won = games?.won ?? 0;
  const lost = games?.lost ?? 0;
  const drawn = games?.drawn ?? 0;
  return {
    games: won + lost + drawn,
    won,
    lost,
    drawn,
    decisions: timing?.decisions ?? 0,
    medianMs: timing?.medianMs === null || timing?.medianMs === undefined ? null : Math.round(Number(timing.medianMs)),
  };
}

/** The board: the champion (none evaluated: null) and Claude's record. */
export async function homeScoreboard(): Promise<ScoreboardResponse> {
  const [groups, claude] = await Promise.all([listExposedLiteNetworks(), claudeRecord()]);
  return ScoreboardResponseSchema.parse({ champion: pickChampion(groups), claude });
}
