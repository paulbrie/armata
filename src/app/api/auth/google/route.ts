import { NextResponse, type NextRequest } from "next/server";
import { parseSearchParams, withRoute } from "@/lib/api/route";
import { OAUTH_FLOW_TTL_SECONDS } from "@/lib/auth/google";
import { OAUTH_FLOW_COOKIE, oauthFlowCookieOptions } from "@/lib/auth/session";
import { redirectToLoginWithError } from "@/lib/auth/redirects";
import { GoogleStartQuerySchema } from "@/schemas/api/google-auth";
import { startGoogleSignIn } from "@/services/server/googleAuthService";

/** Starts Google sign-in: remembers the flow in a signed cookie and sends the browser to Google. */
export const GET = withRoute(async (request: NextRequest) => {
  const { next } = parseSearchParams(request, GoogleStartQuerySchema);
  try {
    const { authorizationUrl, flowToken } = await startGoogleSignIn({ requestOrigin: request.nextUrl.origin, next });
    const response = NextResponse.redirect(authorizationUrl, 302);
    response.headers.set("cache-control", "no-store");
    response.cookies.set(OAUTH_FLOW_COOKIE, flowToken, oauthFlowCookieOptions(OAUTH_FLOW_TTL_SECONDS));
    return response;
  } catch (error) {
    return redirectToLoginWithError(error, next);
  }
});
