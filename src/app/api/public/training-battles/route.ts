import { connection } from "next/server";
import { jsonResponse, withRoute } from "@/lib/api/route";
import { TrainingBattlesResponseSchema } from "@/schemas/api/lite";
import { trainingBattlesTotal } from "@/services/server/trainingBattlesService";

/** Anyone: every training battle played (the home page's hero). */
export const GET = withRoute(async () => {
  // at request time only: `next build` would otherwise try it, and on Railway the build has no database
  await connection();
  const total = await trainingBattlesTotal();
  return jsonResponse(TrainingBattlesResponseSchema, { total }, { headers: { "cache-control": "no-store" } });
});
