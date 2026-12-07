import type { NextRequest } from "next/server";
import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { SESSION_COOKIE } from "@/lib/auth/session";
import { OkResponseSchema } from "@/schemas/api/common";
import { stopImpersonation } from "@/services/server/sessionsService";

/** #441: the super admin's session is theirs again (whoever it acted as meanwhile, so any signed-in session may call it). */
export const DELETE = withRoute(async (request: NextRequest) => {
  const session = await requireSession();
  await stopImpersonation(request.cookies.get(SESSION_COOKIE)?.value, session);
  return jsonResponse(OkResponseSchema, { ok: true });
});
