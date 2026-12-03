import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { OkResponseSchema } from "@/schemas/api/common";
import { UuidSchema } from "@/schemas/common/primitives";
import { revokeApiToken } from "@/services/server/apiTokensService";

export const DELETE = withRoute(async (_request, ctx: RouteContext<"/api/tokens/[id]">) => {
  const session = await requireSession();
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("Token not found");
  await revokeApiToken(session, id.data);
  return jsonResponse(OkResponseSchema, { ok: true });
});
