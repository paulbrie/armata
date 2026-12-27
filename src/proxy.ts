import { denialCounter } from "@/lib/ops/denials";
import { NextResponse, type NextRequest } from "next/server";
import { logger } from "@/lib/logger";
import { CSRF_COOKIE, CSRF_HEADER, SESSION_COOKIE } from "@/lib/auth/constants";
import { cookiePath, cookieSecure } from "@/lib/auth/session";
import { resolveSession } from "@/services/server/sessionsService";
import { csrfTokensMatch, generateCsrfToken, isMutatingMethod } from "@/lib/security/csrf";
import { clientIp, RateLimiter } from "@/lib/security/rate-limit";
import { errorBody } from "@/lib/api/route";
import {
  matchRoute,
  methodAllowed,
  roleAllowed,
  routesTable,
  type HttpMethod,
  type RouteRule,
} from "@/routes-control";

/**
 * Access control for every request (static assets excepted, see `config`), driven by routes-control.ts:
 *   1. the path must be in the table (else 404) with the method listed (else 405);
 *   2. rate limit, when the rule declares one;
 *   3. CSRF double-submit check on POST/PUT/PATCH/DELETE (unless csrfExempt);
 *   4. non-public rules: a live session of an authorised account (sessionsService, #434; else 401 / redirect to
 *      /login), an allowed role (else 403),
 *      then the resourceValidator, if any (else 403).
 * Every response leaves with a CSRF cookie. Paths here exclude the base path (request.nextUrl strips it).
 */

const log = logger.child({ module: "proxy" });
const limiters = new Map<RouteRule, RateLimiter>();

function limiterFor(rule: RouteRule): RateLimiter | null {
  if (!rule.rateLimit) return null;
  let limiter = limiters.get(rule);
  if (!limiter) {
    limiter = new RateLimiter(rule.rateLimit);
    limiters.set(rule, limiter);
  }
  return limiter;
}

const isApiPath = (pathname: string): boolean => pathname === "/api" || pathname.startsWith("/api/");

/**
 * How loud a denial is in the log (#444). 404 and 405 are the internet's scanners trying paths (/.env, /config.json,
 * /CLAUDE.md, POST /): the answer is the defence, so they log at debug (LOG_LEVEL=debug shows them). A refused
 * session, role, CSRF token or rate limit stays a warning.
 */
const denyLogLevel = (status: number): "debug" | "warn" => (status === 404 || status === 405 ? "debug" : "warn");

const isOps = (path: string) => path === "/api/ops" || path.startsWith("/api/ops/");

const unmatchedOps = new RateLimiter({ limit: 30, windowMs: 60_000 });
const denialCounts = {
  debug: denialCounter((count) => log.debug({ count }, "additional ops path or method denials")),
  warn: denialCounter((count) => log.warn({ count }, "additional ops rate limit denials")),
};

function deny(request: NextRequest, status: number, code: string, message: string, headers?: HeadersInit): NextResponse {
  const { pathname } = request.nextUrl;
  const level = denyLogLevel(status);
  if (isOps(pathname)) {
    if (denialCounts[level]()) log[level]({ audit: true, action: "ops.denied", who: "unverified", status }, "request denied");
  } else log[level]({ method: request.method, pathname, status, code }, "request denied");
  if (isApiPath(pathname)) return NextResponse.json(errorBody(code, message), { status, headers });
  return new NextResponse(message, { status, headers: { "content-type": "text/plain; charset=utf-8", ...headers } });
}

function redirectToLogin(request: NextRequest): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  url.searchParams.set("next", `${request.nextUrl.pathname}${request.nextUrl.search}`);
  return NextResponse.redirect(url);
}

function withCsrfCookie(request: NextRequest, response: NextResponse): NextResponse {
  if (!request.cookies.get(CSRF_COOKIE)?.value) {
    response.cookies.set(CSRF_COOKIE, generateCsrfToken(), {
      httpOnly: false, // read by BaseApiClient to echo in the header
      secure: cookieSecure,
      sameSite: "strict",
      path: cookiePath,
    });
  }
  return response;
}

async function check(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;
  const method = request.method.toUpperCase();

  const match = matchRoute(routesTable, pathname);
  const limiter = match && methodAllowed(match.rule, method)
    ? limiterFor(match.rule)
    : isOps(pathname) ? unmatchedOps : null;
  if (limiter) {
    const result = limiter.hit(clientIp(request.headers));
    if (!result.allowed) {
      return deny(request, 429, "rate_limited", "Too many requests, try again later", {
        "retry-after": String(result.retryAfterSeconds),
      });
    }
  }

  if (!match) return deny(request, 404, "not_found", "Not found");
  const { rule, params } = match;
  if (!methodAllowed(rule, method)) {
    return deny(request, 405, "method_not_allowed", "Method not allowed", { allow: rule.methods.join(", ") });
  }

  if (isMutatingMethod(method) && !rule.csrfExempt) {
    if (!csrfTokensMatch(request.cookies.get(CSRF_COOKIE)?.value, request.headers.get(CSRF_HEADER))) {
      return deny(request, 403, "csrf_failed", "Missing or invalid CSRF token");
    }
  }

  if (!rule.public) {
    const user = await resolveSession(request.cookies.get(SESSION_COOKIE)?.value);
    if (!user) {
      if (isApiPath(pathname)) return deny(request, 401, "unauthorized", "Not signed in");
      return redirectToLogin(request);
    }
    if (!roleAllowed(rule, user.role)) return deny(request, 403, "forbidden", "Forbidden");
    if (rule.resourceValidator) {
      const allowed = await rule.resourceValidator({ user, params, method: method as HttpMethod, pathname });
      if (!allowed) return deny(request, 403, "forbidden", "Forbidden");
    }
  }

  return NextResponse.next();
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const response = await check(request);
  return isOps(request.nextUrl.pathname) ? response : withCsrfCookie(request, response);
}

export const config = {
  // everything but Next's own assets and dev endpoints, and the app's metadata files (src/app: favicon.ico, icon.svg,
  // apple-icon.png, #441; robots.txt, #444); public/ files would need a rule in the table
  matcher: ["/((?!_next/|__nextjs|favicon\\.ico$|icon\\.svg$|apple-icon\\.png$|robots\\.txt$).*)"],
};
