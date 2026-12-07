import type { NextRequest } from "next/server";
import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { SESSION_COOKIE } from "@/lib/auth/session";
import { NotFoundError } from "@/lib/errors";
import { OkResponseSchema } from "@/schemas/api/common";
import { UuidSchema } from "@/schemas/common/primitives";
import { startImpersonation } from "@/services/server/sessionsService";

/** Super admins (#441): this session views the app as the account, until DELETE /api/auth/impersonation. */
export const POST = withRoute(async (request: NextRequest, ctx: RouteContext<"/api/admin/users/[id]/impersonation">) => {
  const session = await requireSession();
  const id = UuidSchema.safeParse((await ctx.params).id);
  if (!id.success) throw new NotFoundError("User not found");
  await startImpersonation(request.cookies.get(SESSION_COOKIE)?.value, session, id.data);
  return jsonResponse(OkResponseSchema, { ok: true });
});
