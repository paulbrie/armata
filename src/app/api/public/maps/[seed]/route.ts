import { jsonResponse, withRoute } from "@/lib/api/route";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { isHomeMapSeed } from "@/lib/lite/home-battle";
import { LabMapResponseSchema } from "@/schemas/api/tnn";
import { MapSizeSchema } from "@/schemas/entities/tnn";
import { getLabMap } from "@/services/server/labMapsService";

/**
 * #733, a map for the home page's battle, to anyone: only its maps (`HOME_MAP_SEEDS`, and #945 the brand-new ones of
 * `HOME_FRESH_SEEDS`, each made once by the server's command line and kept), of a size (`?size=`), against the built-in
 * AI at medium or a duel's (`?duel=1`).
 */
export const GET = withRoute(async (request, ctx: RouteContext<"/api/public/maps/[seed]">) => {
  const seed = Number((await ctx.params).seed);
  if (!isHomeMapSeed(seed)) throw new NotFoundError("Not one of the home page's maps");
  const url = new URL(request.url);
  const size = MapSizeSchema.optional().safeParse(url.searchParams.get("size") ?? undefined);
  if (!size.success) throw new ValidationError("Pick small, medium or large", [{ path: "size", message: "Pick small, medium or large" }]);
  const duel = url.searchParams.get("duel") === "1";
  const map = await getLabMap(String(seed), { difficulty: duel ? undefined : "medium", duel, size: size.data });
  // the visitor's browser keeps it for the page's life; a map is remade when armata.game updates
  return jsonResponse(LabMapResponseSchema, { map }, { headers: { "cache-control": "public, max-age=300" } });
});
