import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { LabMapResponseSchema } from "@/schemas/api/tnn";
import { AiDifficultySchema, ArmySchema, MapSeedSchema, MapSizeSchema } from "@/schemas/entities/tnn";
import { getLabMap } from "@/services/server/labMapsService";

/** A map's tick-0 state for the browser's engine (made once by the server's command line, then cached). */
export const GET = withRoute(async (request, ctx: RouteContext<"/api/lab/maps/[seed]">) => {
  await requireSession();
  const seed = MapSeedSchema.safeParse((await ctx.params).seed);
  if (!seed.success) throw new NotFoundError("No such map");
  // ?difficulty=: the built-in AI's level, made into the battle (absent: easy)
  const difficulty = AiDifficultySchema.optional().safeParse(new URL(request.url).searchParams.get("difficulty") ?? undefined);
  if (!difficulty.success) throw new ValidationError("Pick easy, medium or hard", [{ path: "difficulty", message: "Pick easy, medium or hard" }]);
  // ?size= (#733): small (absent), medium or large
  const size = MapSizeSchema.optional().safeParse(new URL(request.url).searchParams.get("size") ?? undefined);
  if (!size.success) throw new ValidationError("Pick small, medium or large", [{ path: "size", message: "Pick small, medium or large" }]);
  // ?army= (#945): the army blue plays, us (absent), europe or eastern; red keeps its own
  const army = ArmySchema.optional().safeParse(new URL(request.url).searchParams.get("army") ?? undefined);
  if (!army.success) throw new ValidationError("Pick us, europe or eastern", [{ path: "army", message: "Pick us, europe or eastern" }]);
  // ?duel=1 (#416): no built-in AI, both sides played in the tab (red's seat beside blue's)
  const map = await getLabMap(seed.data, { difficulty: difficulty.data, duel: new URL(request.url).searchParams.get("duel") === "1", size: size.data, army: army.data });
  // the tab keeps a map for its session; not the browser's cache: after armata.game updates, the map is remade
  return jsonResponse(LabMapResponseSchema, { map }, { headers: { "cache-control": "private, no-cache" } });
});
