# Deploying on Railway (#428)

`.railway/railway.ts` describes the project for Railway's Infrastructure as Code (the `railway` dev dependency is its
typings; the Railway CLI, 5.42.1 or newer, evaluates it). Railway's older per-service `railway.json` is deprecated
and new services can't use it.

## What it declares

- **postgres**: Railway's Postgres. The app gets its `DATABASE_URL` (the private network; no SSL needed there).
- **data**: a volume on `/data`, for what must outlive a deploy: Claude Code's login and settings
  (`CLAUDE_CONFIG_DIR=/data/claude`) and the maps' cache (`TNN_DIR=/data/tnn`).
- **web**: this repository's `main`, built by Railpack (Node from `.nvmrc` / `engines`), on `armata.paulbrie.com`
  (`APP_URL`):
  - build `npm run build:railway`: `scripts/railway-fetch.mjs --force`, i.e. `armata:fetch -- --sim` (Armata's
    decoder, which the agent worker reads battles through and the lab's game worker bundles, and its simulation,
    which the server makes the lab's maps with) and `claude:fetch` (the Claude Code CLI, latest, by Anthropic's native
    installer `https://claude.ai/install.sh` run with HOME in a scratch folder, its binary copied to
    `vendor/claude-code/bin/claude`: a Railway image keeps only the app's folder from the build, not `~/.local`; the
    agent worker's Claude commanders and the terminal's `claude`, #450), then `npm run build` with `SKIP_MIGRATIONS=1`: the
    database isn't reachable while Railway builds.
  - pre-deploy `npm run migrate`: the migrations, before the new deployment takes traffic (a failure stops it).
    The previous deployment is still serving meanwhile: a migration must not drop or rename what it reads (CLAUDE.md,
    Migrations; #438).
  - start `node scripts/railway-start.mjs`: the standalone server and the agent worker side by side (the CLI on
    their PATH; on Railway the worker runs unless `AGENT_WORKER=off`). SIGTERM reaches both; a worker that dies starts
    again. Without the worker nobody joins an AI's seat: the game's room shows "Waiting for program" (#443).
    The server listens on Railway's `PORT`, on every interface (`npm start` and railway-start.mjs pass
    `HOSTNAME=${LISTEN_HOST:-0.0.0.0}`: a container's own HOSTNAME is its name, which the standalone server would
    bind, #439).
  - health check `/api/health` (the database too: 503 while it's down).
  - **one replica**: the lab bridge's hub (`bridgeHub`), the rate limits and the admins' terminals live in the
    process's memory.

## A service connected from the dashboard (#431)

A service made by connecting the repository in Railway's dashboard (without `railway config apply`) gets none of the
above: Railpack's defaults build with `npm run build` and start with `npm start`. Both do the Railway parts
themselves (#443: production ran `npm start`, the server alone, so no agent ever joined its seat): on Railway
(`RAILWAY_PROJECT_ID`, …, or a database on `*.railway.internal`) `npm run build` first fetches what's missing of the
decoder, the simulation and the Claude Code CLI (`scripts/railway-fetch.mjs`), and `npm start` migrates, then runs
`scripts/railway-start.mjs` (server + agent worker; elsewhere the worker needs `AGENT_WORKER=on`: on the box it's
`npm run agent`). `npm run build` also copes with the database: its
migrate step (`--build`) skips, with a warning, when `DATABASE_URL` is on `*.railway.internal` and doesn't resolve
(the private network isn't there during a build), and `npm start` migrates before serving. `next build` doesn't need
a database either (`src/lib/env.ts`: stand-ins while `NEXT_PHASE` is the build's); the server
refuses to start without them. The rest must be set by
hand, in the service's settings, or by applying `.railway/railway.ts` to that project (`railway link`, the service
named `web`):

- Optional now: build command `npm run build:railway`, pre-deploy command `npm run migrate`, start command
  `node scripts/railway-start.mjs` (the defaults above do the same, the start migrating instead of the pre-deploy).
- Variables `APP_URL`, `ADMIN_TERMINAL=on`, `CLAUDE_CONFIG_DIR=/data/claude`, `TNN_DIR=/data/tnn`, `DISABLE_AUTOUPDATER=1`,
  and the Google sign-in (`AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `SUPER_ADMIN_EMAILS`); `SMTP_URL` (and
  optionally `MAIL_FROM`, `ACCESS_REQUEST_EMAILS`) for the access-request emails; `DATABASE_URL` from the Postgres
  service.
- A volume on `/data`, health check `/api/health`, one replica, the custom domain.

## The super admins' web terminal (`/admin/terminal`)

A shell on the server in the browser (xterm.js; `src/lib/terminal/hub.ts`: util-linux's `script` gives each shell
a pseudo-terminal, `stty -F` resizes it; output is long-polled, keys are posted). For super admins only (`SUPER_ADMIN_EMAILS`, #441: not every admin), and only where
`ADMIN_TERMINAL=on` (Railway; off everywhere else: it runs anything typed, as the app's user). Opening and closing
a shell is audited, what's typed isn't, and the terminal's calls stay out of the API console (secrets pass there).
At most 4 shells; one idle for 30 minutes ends; a reload reconnects to the running one; a deploy ends them all.

To connect Claude Code once deployed: Terminal → `claude` → `/login` → open the link, sign in, paste the code back.
The login lands in `/data/claude`, where the agent worker's `claude -p` finds it.

## An agent in its seat that sends no orders (#449)

In the web terminal: `npm run agent:doctor`. It checks, on the server, what the worker needs: the worker process
running (one), Armata's decoder loading, the Claude Code CLI on the PATH and one real decision through it (its login
in `CLAUDE_CONFIG_DIR`; `-- --no-claude` skips that call), the lobby answering, then each agent: its status, its
latest battle, how many decisions it made, failed and sent orders, and the last error. It changes nothing.
While an agent plays, its status line (/agents, /play, the extension) also says what keeps it from deciding: the
last decision failed (and why), the battle's view doesn't read, or the stream doesn't decode.

## In the app

- `NEXT_BASE_PATH` unset: served at the root (it's build time: changing it needs a rebuild).
- `APP_URL` is set to the custom domain. Without it, it defaults to `https://$RAILWAY_PUBLIC_DOMAIN`
  (`src/lib/env.ts`, and the extension's build, which bakes it in). Google's redirect URI to register:
  `https://armata.paulbrie.com/api/auth/callback/google`.
- Client IPs for the rate limits: Railway's edge sets `X-Real-IP`, which `src/lib/security/rate-limit.ts` reads first.
- Logs: one JSON line each, the level as a word (`"level":"info"`), which Railway's log view filters on.
- Cookies are `Secure` in production (Railway serves https).

## First deploy

1. `railway config plan`, then `railway config apply` (with `RAILWAY_API_TOKEN`, an account token, or after
   `railway login`).
2. Set the Google sign-in once (each apply keeps it, `preserve()`): `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` (without
   them nobody can sign in: Google is the only way, #434, and migration 0010 dropped the passwords) and
   `SUPER_ADMIN_EMAILS`, plus `CRON_SECRET` as needed. Locked out all the same (no Google variables, a wrong
   client): `railway ssh --service web -- npm run -s session:create -- --email … --hours 1` prints a session for the
   `armata_session` cookie (its `session.create` audit line, origin `command-line`, shows in that shell, not in the
   service's logs).
   No session secret: sessions live in the database.
3. DNS: a CNAME from `armata.paulbrie.com` to the target Railway shows for the custom domain.
4. The first admin: sign in with Google as one of `SUPER_ADMIN_EMAILS` (or authorise someone beforehand:
   `railway ssh --service web -- npm run user:create -- --email … --role admin`).
5. Terminal → `claude` → `/login`.

## Not on Railway

- The server trainer (`npm run trainer`): ~300 MB per game thread; trainings run in people's /lab tabs instead.
  `SERVER_TRAINING` is off on Railway by default (#456): the Lab offers only "This browser", the API refuses a
  training (or a resumed one) for the server, and one that doesn't say where goes to a browser. A server training
  from before carries on in a browser.
