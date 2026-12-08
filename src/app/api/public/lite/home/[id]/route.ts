import { connection } from "next/server";
import { jsonResponse, withRoute } from "@/lib/api/route";
import { NotFoundError } from "@/lib/errors";
import { HomeLiteSaveResponseSchema } from "@/schemas/api/lite";
import { UuidSchema } from "@/schemas/common/primitives";
import { getHomeLiteSave } from "@/services/server/liteNetworksService";

/** Anyone (#669): one save shown on the home page, with its networks (never its owner); one not shown is not found. */
export const GET = withRoute(async (_request, ctx: RouteContext<"/api/public/lite/home/[id]">) => {
  await connection();
  const parsed = UuidSchema.safeParse((await ctx.params).id);
  if (!parsed.success) throw new NotFoundError("Not on the home page");
  const home = await getHomeLiteSave(parsed.data);
  return jsonResponse(HomeLiteSaveResponseSchema, home, { headers: { "cache-control": "no-store" } });
});
