import { jsonResponse, withRoute } from "@/lib/api/route";
import { SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth/session";
import { OkResponseSchema } from "@/schemas/api/common";

export const POST = withRoute(async () => {
  const response = jsonResponse(OkResponseSchema, { ok: true });
  response.cookies.set(SESSION_COOKIE, "", sessionCookieOptions(0));
  return response;
});
