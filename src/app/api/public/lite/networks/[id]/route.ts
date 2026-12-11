import { connection } from "next/server";
import { jsonResponse, withRoute } from "@/lib/api/route";
import { NotFoundError } from "@/lib/errors";
import { LiteSaveSchema } from "@/schemas/entities/lite";
import { UuidSchema } from "@/schemas/common/primitives";
import { getExposedLiteSave } from "@/services/server/liteNetworksService";

/** Anyone: a battlegroup shown on /networks as a file (its networks and settings: /training's Import reads it); one not shown is not found. */
export const GET = withRoute(async (_request, ctx: RouteContext<"/api/public/lite/networks/[id]">) => {
  await connection();
  const parsed = UuidSchema.safeParse((await ctx.params).id);
  if (!parsed.success) throw new NotFoundError("Not shown on /networks");
  const save = await getExposedLiteSave(parsed.data);
  return jsonResponse(LiteSaveSchema, save, { headers: { "cache-control": "no-store" } });
});
