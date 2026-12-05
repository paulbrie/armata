import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { LabMapResponseSchema } from "@/schemas/api/tnn";
import { AiDifficultySchema, MapSeedSchema } from "@/schemas/entities/tnn";
import { getLabMap } from "@/services/server/labMapsService";

/** A map's tick-0 state for the browser's engine (made once by the server's command line, then cached). */
export const GET = withRoute(async (request, ctx: RouteContext<"/api/lab/maps/[seed]">) => {
  await requireSession();
  const seed = MapSeedSchema.safeParse((await ctx.params).seed);
  if (!seed.success) throw new NotFoundError("No such map");
  // ?difficulty=: the built-in AI's level, made into the battle (absent: easy)
  const difficulty = AiDifficultySchema.optional().safeParse(new URL(request.url).searchParams.get("difficulty") ?? undefined);
  if (!difficulty.success) throw new ValidationError("Pick easy, medium or hard", [{ path: "difficulty", message: "Pick easy, medium or hard" }]);
  const map = await getLabMap(seed.data, { difficulty: difficulty.data });
  // a map is the same for a given seed and game build: the tab keeps it for its session
  return jsonResponse(LabMapResponseSchema, { map }, { headers: { "cache-control": "private, max-age=3600" } });
});
