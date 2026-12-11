import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { LookUpUserResponseSchema } from "@/schemas/api/admin-users";
import { UuidSchema } from "@/schemas/common/primitives";
import { lookUpUser } from "@/services/server/usersService";

/** Admins (#908): look up on the web who this account's owner probably is. Starts it; the account comes back running. */
export const POST = withRoute(async (_request, ctx: RouteContext<"/api/admin/users/[id]/lookup">) => {
  const session = await requireSession();
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("User not found");
  const { user } = await lookUpUser(session, id.data);
  return jsonResponse(LookUpUserResponseSchema, { user });
});
