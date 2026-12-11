import { connection } from "next/server";
import { jsonResponse, withRoute } from "@/lib/api/route";
import { ScoreboardResponseSchema } from "@/schemas/api/scoreboard";
import { homeScoreboard } from "@/services/server/scoreboardService";

/** Anyone: the home page's scoreboard (#868): the best battlegroup shown against Armata's AI, and Claude's totals. */
export const GET = withRoute(async () => {
  // at request time only: `next build` would otherwise try it, and on Railway the build has no database
  await connection();
  return jsonResponse(ScoreboardResponseSchema, await homeScoreboard(), { headers: { "cache-control": "no-store" } });
});
