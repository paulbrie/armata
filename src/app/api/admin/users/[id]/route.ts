import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { NotFoundError } from "@/lib/errors";
import { AdminUserResponseSchema, SetUserAccessRequestSchema } from "@/schemas/api/admin-users";
import { OkResponseSchema } from "@/schemas/api/common";
import { UuidSchema } from "@/schemas/common/primitives";
import { deleteUserAccount, setUserAccess } from "@/services/server/usersService";

async function userId(ctx: RouteContext<"/api/admin/users/[id]">): Promise<string> {
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("User not found");
  return id.data;
}

/** Admins (#430): let an account in (accept, give back) or keep it out (decline, take away). */
export const PATCH = withRoute(async (request, ctx: RouteContext<"/api/admin/users/[id]">) => {
  const session = await requireSession();
  const id = await userId(ctx);
  const { status } = await parseJsonBody(request, SetUserAccessRequestSchema);
  const user = await setUserAccess(session, id, status);
  return jsonResponse(AdminUserResponseSchema, { user });
});

/** Delete an account that isn't authorised, with everything it owns. */
export const DELETE = withRoute(async (_request, ctx: RouteContext<"/api/admin/users/[id]">) => {
  const session = await requireSession();
  await deleteUserAccount(session, await userId(ctx));
  return jsonResponse(OkResponseSchema, { ok: true });
});
