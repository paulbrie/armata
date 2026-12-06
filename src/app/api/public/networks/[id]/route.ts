import { jsonResponse, withRoute } from "@/lib/api/route";
import { NotFoundError } from "@/lib/errors";
import { NetworkFileSchema } from "@/schemas/entities/tnn";
import { UuidSchema } from "@/schemas/common/primitives";
import { getExposedNetworkFile } from "@/services/server/tnnService";

/** Anyone (#416): an exposed network as a file for `armata-tnn.mjs` (a private one is not found). */
export const GET = withRoute(async (_request, ctx: RouteContext<"/api/public/networks/[id]">) => {
  const parsed = UuidSchema.safeParse((await ctx.params).id);
  if (!parsed.success) throw new NotFoundError("Network not found");
  const file = await getExposedNetworkFile(parsed.data);
  // a name safe for a file: letters, digits, dots and dashes
  const filename = `${file.name.replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "") || "network"}.json`;
  return jsonResponse(NetworkFileSchema, file, {
    headers: { "cache-control": "no-store", "content-disposition": `attachment; filename="${filename}"` },
  });
});
