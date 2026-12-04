import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { LabMapResponseSchema } from "@/schemas/api/tnn";
import { MapSeedSchema } from "@/schemas/entities/tnn";
import { getLabMap } from "@/services/server/labMapsService";

/** A map's tick-0 state for the browser's engine (made once by the server's command line, then cached). */
export const GET = withRoute(async (_request, ctx: RouteContext<"/api/lab/maps/[seed]">) => {
  await requireSession();
  const seed = MapSeedSchema.safeParse((await ctx.params).seed);
  if (!seed.success) throw new NotFoundError("No such map");
  const map = await getLabMap(seed.data);
  // a map is the same for a given seed and game build: the tab keeps it for its session
  return jsonResponse(LabMapResponseSchema, { map }, { headers: { "cache-control": "private, max-age=3600" } });
});
