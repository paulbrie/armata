import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth/session";
import { LoginRequestSchema, LoginResponseSchema } from "@/schemas/api/auth";
import { login } from "@/services/server/authService";

export const POST = withRoute(async (request) => {
  const input = await parseJsonBody(request, LoginRequestSchema);
  const { user, token, maxAgeSeconds } = await login(input);
  const response = jsonResponse(LoginResponseSchema, { user });
  response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(maxAgeSeconds));
  return response;
});
