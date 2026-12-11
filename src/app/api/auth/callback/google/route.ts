import type { NextRequest } from "next/server";
import { withRoute } from "@/lib/api/route";
import { SignInFlowError } from "@/lib/errors";
import { readOAuthFlow } from "@/lib/auth/google";
import { OAUTH_FLOW_COOKIE, oauthFlowCookieOptions, SESSION_COOKIE, sessionCookieOptions } from "@/lib/auth/session";
import { redirectToLoginWithError, redirectWithinApp } from "@/lib/auth/redirects";
import { GoogleCallbackQuerySchema } from "@/schemas/api/google-auth";
import { completeGoogleSignIn } from "@/services/server/googleAuthService";

/** Google redirects here (the URI registered for the OAuth client): sign in, then land on `next`. */
export const GET = withRoute(async (request: NextRequest) => {
  const flow = readOAuthFlow(request.cookies.get(OAUTH_FLOW_COOKIE)?.value);
  const query = GoogleCallbackQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));

  let response;
  try {
    if (!query.success) throw new SignInFlowError("google_failed", "Malformed callback query");
    const { token, maxAgeSeconds, next } = await completeGoogleSignIn({
      requestOrigin: request.nextUrl.origin,
      query: query.data,
      flow,
      userAgent: request.headers.get("user-agent"),
    });
    response = redirectWithinApp(next);
    response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(maxAgeSeconds));
  } catch (error) {
    response = redirectToLoginWithError(error, flow?.next);
  }
  // single use, whatever happened
  response.cookies.set(OAUTH_FLOW_COOKIE, "", oauthFlowCookieOptions(0));
  return response;
});
