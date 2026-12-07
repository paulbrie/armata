import type { NextRequest } from "next/server";
import { jsonResponse, withRoute } from "@/lib/api/route";
import { SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth/session";
import { OkResponseSchema } from "@/schemas/api/common";
import { deleteSession } from "@/services/server/sessionsService";

/** Signs out: the session's row goes (#434: it can't be used again, even with a copy of the cookie), the cookie too. */
export const POST = withRoute(async (request: NextRequest) => {
  await deleteSession(request.cookies.get(SESSION_COOKIE)?.value);
  const response = jsonResponse(OkResponseSchema, { ok: true });
  response.cookies.set(SESSION_COOKIE, "", sessionCookieOptions(0));
  return response;
});
