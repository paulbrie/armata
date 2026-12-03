import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { MeResponseSchema } from "@/schemas/api/auth";
import { getSessionUser } from "@/services/server/authService";

export const GET = withRoute(async () => {
  const claims = await requireSession();
  const user = await getSessionUser(claims);
  return jsonResponse(MeResponseSchema, { user }, { headers: { "cache-control": "no-store" } });
});
