import "server-only";
import { NextResponse } from "next/server";
import { withBasePath } from "@/lib/base-path";
import { logger } from "@/lib/logger";
import { AppError, SignInFlowError } from "@/lib/errors";

/**
 * Responses for browser-navigation auth routes (OAuth start / callback), which answer with redirects, not
 * JSON. Same-app targets use a relative Location (path + base path), so the public host behind nginx is kept.
 */
export function redirectWithinApp(path: string, status: 302 | 303 = 303): NextResponse {
  return new NextResponse(null, { status, headers: { location: withBasePath(path), "cache-control": "no-store" } });
}

/** Back to the login page with `?error=<code>` (a SIGN_IN_ERRORS key); the details only go to the log. */
export function redirectToLoginWithError(error: unknown, next?: string): NextResponse {
  const reason = error instanceof SignInFlowError ? error.reason : "google_failed";
  if (error instanceof AppError) {
    logger.warn({ reason, detail: error.message }, "sign-in redirect failed");
  } else {
    logger.error({ err: error }, "sign-in redirect failed");
  }
  const query = new URLSearchParams({ error: reason });
  if (next && next !== "/dashboard") query.set("next", next);
  return redirectWithinApp(`/login?${query.toString()}`);
}
