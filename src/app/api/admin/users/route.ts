import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { AdminUserResponseSchema, AdminUsersResponseSchema, AuthorizeEmailRequestSchema } from "@/schemas/api/admin-users";
import { authorizeEmail, listUsersForAdmin } from "@/services/server/usersService";

/** Admins (#430): every account, the ones waiting for an answer first. */
export const GET = withRoute(async () => {
  const session = await requireSession();
  const users = await listUsersForAdmin(session);
  return jsonResponse(AdminUsersResponseSchema, { users }, { headers: { "cache-control": "no-store" } });
});

/** Authorise an email before its owner signs in. */
export const POST = withRoute(async (request) => {
  const session = await requireSession();
  const input = await parseJsonBody(request, AuthorizeEmailRequestSchema);
  const user = await authorizeEmail(session, input);
  return jsonResponse(AdminUserResponseSchema, { user }, { status: 201 });
});
