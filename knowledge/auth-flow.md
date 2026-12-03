# Auth flow

## Cookies

| cookie | set by | flags | purpose |
|---|---|---|---|
| `armata_csrf` | `src/proxy.ts`, on any response when missing | readable by JS, SameSite=Strict, path = base path | double-submit CSRF token |
| `armata_session` | `POST /api/auth/login` | httpOnly, SameSite=Lax, Secure in production, path = base path, 7 days | the session JWT |

Names are prefixed and paths scoped because several apps share the host under different base paths.

## Login

1. `/login` (public) renders `LoginForm`: react-hook-form + `zodResolver(LoginRequestSchema)`.
2. Submit → `login()` action → `authApiClient.login()` → `POST /api/auth/login` with header
   `x-csrf-token` = the CSRF cookie.
3. Proxy: rule is public, rate limited (10 / 15 min / IP), CSRF checked.
4. Route parses `LoginRequestSchema` (email trimmed + lower-cased) → `authService.login()`:
   look up the user, `bcrypt.compare` (against a dummy hash when the email is unknown, so timing doesn't
   leak it), one error message for both failures (401 `unauthorized`), audit line `auth.login`.
5. On success: `signSession()` (jose, HS256, `sub` = user id, `email`, `role`, iss/aud `armata`,
   `exp` = `SESSION_TTL_HOURS`), set as the session cookie; body `{ user }` (PublicUser, no hash).
6. The action stores the user in `$auth` and navigates to `safeRedirectPath(next)` (same-app paths only,
   default `/dashboard`).

## Protected pages and APIs

- Proxy verifies the JWT (`verifySession`: signature, alg, iss, aud, exp, then `SessionClaimsSchema`).
  Missing/invalid → pages redirect to `/login?next=<path>`, APIs get 401. Wrong role → 403. A rule's
  `resourceValidator({ user, params, method, pathname })` can then deny per resource (ownership).
- `/dashboard` is a static shell; `DashboardView` calls `loadCurrentUser()` → `GET /api/auth/me`, which
  re-verifies the cookie itself (`requireSession()`) and loads the user fresh from the DB (a deleted user
  gets 401). A 401 there sends the browser to `/login?next=/dashboard`.

## Logout

`POST /api/auth/logout` (public so an expired session can still log out, CSRF checked) clears the session
cookie. The `logout()` action clears `$auth` even if the call fails, then navigates to `/login`.

## Limits of this design

- Sessions are stateless: a token can't be revoked before it expires. To add revocation, store a
  `token_version` on users (put it in the JWT, compare in `getSessionUser`) or a sessions table.
- The rate limiter is per process and in memory; use a shared store (Postgres / Redis) before scaling out.
- Client IP is `X-Real-IP`, else the last `X-Forwarded-For` hop (never the first: the client writes it); nginx must set `proxy_set_header X-Real-IP $remote_addr`.
