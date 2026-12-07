import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { isSuperAdmin } from "@/lib/auth/super-admin";
import { MeResponseSchema } from "@/schemas/api/auth";
import { getSessionUser } from "@/services/server/authService";

export const GET = withRoute(async () => {
  const claims = await requireSession();
  const user = await getSessionUser(claims);
  const impersonator = claims.impersonator ? { id: claims.impersonator.sub, email: claims.impersonator.email } : null;
  const superAdmin = !impersonator && isSuperAdmin(user.email);
  return jsonResponse(MeResponseSchema, { user, superAdmin, impersonator }, { headers: { "cache-control": "no-store" } });
});
