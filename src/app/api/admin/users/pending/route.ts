import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { PendingUsersResponseSchema } from "@/schemas/api/admin-users";
import { countPendingUsers } from "@/services/server/usersService";

/** Admins (#430): how many sign-in requests wait for an answer (the header's badge). */
export const GET = withRoute(async () => {
  const session = await requireSession();
  const pending = await countPendingUsers(session);
  return jsonResponse(PendingUsersResponseSchema, { pending }, { headers: { "cache-control": "no-store" } });
});
