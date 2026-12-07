# Auth flow

## Cookies

| cookie | set by | flags | purpose |
|---|---|---|---|
| `armata_csrf` | `src/proxy.ts`, on any response when missing | readable by JS, SameSite=Strict, path = base path | double-submit CSRF token |
| `armata_session` | `POST /api/auth/login`, `GET /api/auth/callback/google` | httpOnly, SameSite=Lax, Secure in production, path = base path, 7 days | the session JWT |
| `armata_oauth` | `GET /api/auth/google` (cleared by the callback) | httpOnly, SameSite=Lax, Secure in production, path = base path + `/api/auth`, 10 min | signed Google sign-in flow: state, nonce, PKCE verifier, return path |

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

## Sign in with Google

OpenID Connect authorization-code flow with PKCE, state and nonce, built on `jose` (no auth library).
Protocol: `src/lib/auth/google.ts`; orchestration: `src/services/server/googleAuthService.ts`.

1. `/login` shows "Continue with Google": a plain link (full navigation) to
   `GET /api/auth/google?next=<path>` (public, 30 / 15 min / IP).
2. `startGoogleSignIn()` makes a random state, nonce and PKCE verifier and signs them, plus
   `safeRedirectPath(next)`, into the `armata_oauth` cookie (HS256 with `JWT_SECRET`, audience
   `armata:oauth-flow`, so it can never pass for a session and a session can never pass for it). The
   browser goes to Google with `code_challenge` (S256), `state`, `nonce`, `scope=openid email profile`,
   `prompt=select_account`.
3. Google redirects to `GET /api/auth/callback/google` (public, rate limited; the URI registered with the
   OAuth client is `APP_URL` + base path + `/api/auth/callback/google`, i.e.
   `https://paul.cloud.teleporthq.ai/projects/armata/api/auth/callback/google`). `completeGoogleSignIn()`:
   `?error=` means cancelled. The flow cookie must verify and its state must equal `?state=` (else
   "expired": this also blocks login CSRF). Then the code + verifier are exchanged at Google's token
   endpoint. The ID token is verified against Google's JWKS (RS256, iss `accounts.google.com`, aud =
   `AUTH_GOOGLE_ID`, exp) and must carry our nonce and `email_verified: true`.
4. `upsertGoogleUser()` (audited `user.google-sign-in`) takes the user linked to that Google `sub`. Failing
   that, it takes the user with the same email and links it (Google vouched for the address; their
   password keeps working). Failing that, it creates a password-less `user` that is `pending` (#430, below).
   An email listed in `SUPER_ADMIN_EMAILS` gets (and keeps) the `admin` role and is always `approved`. Nothing
   here demotes anyone. An account that isn't `approved` gets no session: `/login?error=access_pending` (shown
   as news, not as an error) or `access_denied`, and its try is recorded (`access_requested_at`) for the admins.
5. Success: the usual session cookie, 303 to the saved path (relative `Location`, so the public host
   behind nginx is kept). Failure: 303 to `/login?error=<code>`; the login form shows the message from
   `SIGN_IN_ERRORS` (`src/schemas/api/google-auth.ts`), and the details only go to the log. The flow
   cookie is cleared either way.

Unset `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` → `/login?error=google_unavailable`. Accounts created by
Google have `password_hash = null`: password login fails for them with the usual message.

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

- Sessions are stateless JWTs, but every API call re-reads the account (#430): taking an account's access away
  ends all its sessions at once. Ending one session alone (a stolen cookie) still needs a `token_version` on
  users (put it in the JWT, compare in `authorizedClaims`) or a sessions table.
- The rate limiter is per process and in memory; use a shared store (Postgres / Redis) before scaling out.
- Client IP is `X-Real-IP`, else the last `X-Forwarded-For` hop (never the first: the client writes it); nginx must set `proxy_set_header X-Real-IP $remote_addr`.

## Extension tokens (the browser extension)

The Commander extension runs on armata.game, another site: it can't use the session cookie (SameSite, and
its calls go out from the extension's service worker with `credentials: "omit"`). It sends
`Authorization: Bearer armata_ext_<43 base64url chars>` instead.

- Created on the Agents page (`POST /api/tokens`, session + CSRF as usual): 32 random bytes, shown once,
  stored as SHA-256 (`api_tokens`). At most 10 live per user; `DELETE /api/tokens/:id` revokes at once.
- Accepted only by `/api/ext/*`: those rows are `public: true, csrfExempt: true` in the routes table (no
  cookie, so nothing for CSRF to protect) with a per-IP rate limit, and every handler starts with
  `requireApiToken(request)` (`apiTokensService`), which 401s a missing, malformed, unknown or revoked token
  and returns the token's user. Ownership checks are the services' own (owner or admin), as for the cookie
  routes. No CORS headers: only the extension (host permission) can read the answers.
- In the extension, the token lives in `chrome.storage.local` (the game's page can't read it) and only the
  background worker adds it to requests; the panel's shadow root is closed.

## Who may sign in (#430)

`users.status`: `pending` (a new Google account, waiting for an admin), `approved`, `denied` (declined, or access
taken away). Accounts from before the column (migration 0009) and accounts made by `npm run user:create` are
`approved`. The admins' `/admin/users` page (`/api/admin/users*`, `usersService`): accept / decline a request,
take access away / give it back, authorise an email beforehand (a password-less approved account that the owner's
first Google sign-in links by email), delete an account that isn't authorised (with everything it owns). Nobody
changes their own access or a super admin's. The header's Users link shows how many wait (polled every minute
while an admin's tab is visible, `GET /api/admin/users/pending`), and the dashboard says it too.

Taking access away works at once, although sessions are 7-day JWTs: `requireSession()` re-reads the account on
every API call (`authorizedClaims`: gone or not approved → 401; the role is the account's current one), password
login refuses it (403 after a right password), extension tokens and lab bridge tokens join on `status = approved`,
and the agent worker (`listRunnableAgents`) and the trainer (`claimNextTraining`) skip its AIs and trainings.
Pages are static shells: the proxy only checks the JWT; their data calls get the 401.
