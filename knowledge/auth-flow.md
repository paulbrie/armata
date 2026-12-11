# Auth flow

## Cookies

| cookie | set by | flags | purpose |
|---|---|---|---|
| `armata_csrf` | `src/proxy.ts`, on any response when missing | readable by JS, SameSite=Strict, path = base path | double-submit CSRF token |
| `armata_session` | `GET /api/auth/callback/google` (and `npm run session:create`, for the e2e smoke) | httpOnly, SameSite=Lax, Secure in production, path = base path, 7 days | a random session token (its SHA-256 in `sessions`) |
| `armata_oauth` | `GET /api/auth/google` (cleared by the callback) | httpOnly, SameSite=Lax, Secure in production, path = base path + `/api/auth`, 10 min | the Google sign-in in progress: state, nonce, PKCE verifier, return path, start time |

Names are prefixed and paths scoped because several apps share the host under different base paths.

Google is the only way in (#434): no passwords, no JWT, no signing secret. `jose` only verifies Google's ID token.

## Sign in with Google

OpenID Connect authorization-code flow with PKCE, state and nonce (no auth library).
Protocol: `src/lib/auth/google.ts`; orchestration: `src/services/server/googleAuthService.ts`.

1. `/login` shows "Continue with Google": a plain link (full navigation) to
   `GET /api/auth/google?next=<path>` (public, 30 / 15 min / IP).
2. `startGoogleSignIn()` draws a random state, nonce and PKCE verifier and puts them, with
   `safeRedirectPath(next)` and the start time, into the `armata_oauth` cookie (`encodeOAuthFlow`: base64url JSON,
   not signed: it holds only random values a forger can't know, which Google's answer must match, and the return
   path is made safe again when used). The browser goes to Google with `code_challenge` (S256), `state`, `nonce`,
   `scope=openid email profile`, `prompt=select_account`.
3. Google redirects to `GET /api/auth/callback/google` (public, rate limited; the URI registered with the
   OAuth client is `APP_URL` + base path + `/api/auth/callback/google`, i.e.
   `https://example.com/projects/armata/api/auth/callback/google`). `completeGoogleSignIn()`:
   `?error=` means cancelled. The flow cookie must parse (`readOAuthFlow`: the schema, at most 10 minutes old)
   and its state must equal `?state=` (else "expired": this also blocks login CSRF). Then the code + verifier are
   exchanged at Google's token endpoint. The ID token is verified against Google's JWKS (RS256, iss
   `accounts.google.com`, aud = `AUTH_GOOGLE_ID`, exp) and must carry our nonce and `email_verified: true`.
4. `upsertGoogleUser()` (audited `user.google-sign-in`) takes the user linked to that Google `sub`. Failing
   that, it takes the user with the same email and links it (Google vouched for the address; an admin may have
   authorised it beforehand). Failing that, it creates a `user` that is `pending` (#430, below).
   An email listed in `SUPER_ADMIN_EMAILS` gets (and keeps) the `admin` role and is always `approved`. Nothing
   here demotes anyone. An account that isn't `approved` gets no session: `/login?error=access_pending` (shown
   as news, not as an error) or `access_denied`, and its try is recorded (`access_requested_at`) for the admins.
5. Success: `createSession()` (`sessionsService`: 32 random bytes in the cookie, their SHA-256 in `sessions`,
   expiring after `SESSION_TTL_HOURS`; expired rows are swept then), 303 to the saved path (relative `Location`,
   so the public host behind nginx is kept; a full load, so no client-side cached redirect is reused). Failure:
   303 to `/login?error=<code>`; the login page shows the message from `SIGN_IN_ERRORS`
   (`src/schemas/api/google-auth.ts`), and the details only go to the log. The flow cookie is cleared either way.

Unset `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` → `/login?error=google_unavailable`: nobody can sign in.

## Protected pages and APIs

- Proxy looks the session up (`resolveSession`: the token's hash, not expired, joined with its user, who must be
  `approved`; the role is the account's current one). None → pages redirect to `/login?next=<path>`, APIs get
  401. Wrong role → 403. A rule's `resourceValidator({ user, params, method, pathname })` can then deny per
  resource (ownership).
- Route handlers look it up again themselves (`requireSession()`), not trusting the proxy alone.
- `/dashboard` is a static shell; `DashboardView` calls `loadCurrentUser()` → `GET /api/auth/me`. A 401 there
  sends the browser to `/login?next=/dashboard`.

## Logout

`POST /api/auth/logout` (public so an expired session can still sign out, CSRF checked) deletes the session's
row (a copy of the cookie is useless afterwards) and clears the cookie. The `logout()` action clears `$auth` even
if the call fails, then navigates to `/login`.

## Operators and the e2e smoke

- `npm run user:create -- --email a@b.c [--role admin]` authorises an account (new, or an existing one approved
  again); its owner signs in with Google.
- `npm run session:create -- --email a@b.c [--hours 1]` authorises it and opens a session, printing the cookie's
  value: `e2e/global-setup.ts` signs the smoke account in this way (`E2E_SESSION`; `e2e/user.ts` `signIn()`).

## Limits of this design

- Every non-public request reads its session from the database (an indexed lookup by hash); `lastUsedAt` is
  written at most once a minute per session.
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
take access away / give it back, authorise an email beforehand (an approved account that the owner's first
Google sign-in links by email), delete an account that isn't authorised (with everything it owns). Nobody
changes their own access or a super admin's. The header's Users link shows how many wait (polled every minute
while an admin's tab is visible, `GET /api/admin/users/pending`), and the dashboard says it too.

Each request is also mailed (`notificationsService`, nodemailer over `SMTP_URL`) to `ACCESS_REQUEST_EMAILS`, else
`SUPER_ADMIN_EMAILS`, with a link to the Users page: a new waiting account, and one still waiting that asks again a
day or more after its last try ("again"); a declined account is never mailed about. Sent in the background of the
sign-in; without `SMTP_URL`, or when the server refuses, it is only logged.

Who asks (#908): each request keeps what its Google sign-in tells (`users.profile`, `src/lib/people/profile.ts`):
Google's photo, given and family name, the Workspace domain (`hd`: a work or school account), the language, the
device (from the user agent), and whether the address is a public mailbox's; the Users page and the mail show it. An
authorised account's sign-ins keep nothing. On the page, for someone waiting or declined:
- **Look them up** (`POST /api/admin/users/:id/lookup`, `lib/people/lookup.ts`): `claude -p` with WebSearch and
  WebFetch only (as the agent worker's commanders, its login in `CLAUDE_CONFIG_DIR`) searches the public web for who
  they probably are: a summary, a confidence and the pages it rests on, in `users.lookup`. It runs in the background
  of the web process (4 min at most; the page reads the accounts again every 4 s meanwhile). One statement claims it
  (#913): never an authorised account (409), and two clicks at once start one search. One still `running`
  after a restart shows as failed.
- **Email them** (`lib/people/alpha-mail.ts`): a `mailto:` on the alpha email, asking what they'd like to do during
  the alpha (the admin's mail client sends it), or its text copied.

Sees every network (#925): an admin's switch on an authorised account's row (`users.sees_all_networks`, PATCH
`/api/admin/users/:id` `{ seesAllNetworks }`). Its agents may then play any user's network, tiny nets and Training
saves alike, as an admin's may (`agentsService.checkNetwork`); its Agents page lists them under "Other players'"
(`GET /api/agents/networks`: names and numbers, never the owner). Switched off, an agent keeps the network it holds.

Taking access away works at once: every session lookup joins the account and requires `approved` (the proxy and
`requireSession()`), extension tokens and lab bridge tokens join on `status = approved` too, and the agent worker
(`listRunnableAgents`) and the trainer (`claimNextTraining`) skip its AIs and trainings.

## Super admins: viewing the app as someone else (#441)

`SUPER_ADMIN_EMAILS` are admins that nobody can demote or lock out (#430), and the only ones with the server's terminal
(`/admin/terminal`), "View as" and the networks' export / import (routes-control's `superAdminOnly` validator, and
the services check again: `isSuperAdmin()` in `src/lib/auth/super-admin.ts`). It is decided on the email the
request acts as, so a super admin viewing as someone else isn't one meanwhile.

**View as** (`/admin/users`, an authorised account that isn't the super admin's own or another super admin's):
`POST /api/admin/users/:id/impersonation` sets `sessions.acting_as_user_id` on the super admin's *own* session row
(no second session, no second cookie). `resolveSession` then answers with the viewed account (`sub`, `email`, `role`)
and `impersonator` (the super admin), so the proxy, every handler and every service see that account; `/api/auth/me`
says `impersonator`, and the header shows a strip on every page ("Viewing the app as …", **Stop viewing as**:
`DELETE /api/auth/impersonation`, open to any signed-in session since it acts as the viewed account). The super
admin's other sessions (another browser) stay theirs. It ends by itself when the viewed account loses its access
(the super admin is themselves again) or the session's owner leaves `SUPER_ADMIN_EMAILS`; signing out ends the
session altogether. Start and stop leave audit lines (`session.impersonation.start` / `.stop`); what is done
meanwhile is audited as the viewed account.

**Networks between servers** (the Users page, super admins): `GET /api/admin/networks` downloads every kept network
as one file (`armata-tnn-networks`: owner by email, no training), `POST` imports such a file: each to the account
with that email here, else to the importer; one already here (same owner, name, creation time) is skipped.
