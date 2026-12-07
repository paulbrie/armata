# Deploying on Railway (#428)

`.railway/railway.ts` describes the project for Railway's Infrastructure as Code (the `railway` dev dependency is its
typings; the Railway CLI, 5.42.1 or newer, evaluates it). Railway's older per-service `railway.json` is deprecated
and new services can't use it.

## What it declares

- **postgres**: Railway's Postgres. The app gets its `DATABASE_URL` (the private network; no SSL needed there).
- **web**: this repository's `main`, built by Railpack (Node from `.nvmrc` / `engines`):
  - build `npm run build:railway`: `armata:fetch -- --sim` (Armata's decoder, bundled into the lab's game worker,
    and its simulation, which the server makes the lab's maps with), then `npm run build` with `SKIP_MIGRATIONS=1`:
    the database isn't reachable while Railway builds.
  - pre-deploy `npm run migrate`: the migrations, before the new deployment takes traffic (a failure stops it).
  - start `node .next/standalone/server.js`: node itself (not `npm start`, which migrates again), so Railway's
    SIGTERM reaches the server. It listens on Railway's `PORT`, on every interface (`HOSTNAME=0.0.0.0`; the
    standalone server otherwise binds the container's name).
  - health check `/api/health` (the database too: 503 while it's down).
  - **one replica**: the lab bridge's hub (`bridgeHub`) and the rate limits live in the process's memory.

## In the app

- Served at the root: leave `NEXT_BASE_PATH` unset (it's build time: changing it needs a rebuild).
- `APP_URL` defaults to `https://$RAILWAY_PUBLIC_DOMAIN` (`src/lib/env.ts`, and the extension's build, which bakes
  it in). Set it for a custom domain, and register `<APP_URL>/api/auth/callback/google` with Google.
- Client IPs for the rate limits: Railway's edge sets `X-Real-IP`, which `src/lib/security/rate-limit.ts` reads first.
- Logs: one JSON line each, the level as a word (`"level":"info"`), which Railway's log view filters on.
- Cookies are `Secure` in production (Railway serves https).
- `.tnn` (the maps' cache) is the container's disk: a deploy empties it and the first map of each seed takes ~6 s
  again. Mount a volume on `/app/.tnn` to keep it.

## First deploy

1. `railway login`, `railway link` (or let `apply` create the project), then `railway config plan` and
   `railway config apply`.
2. Set the secrets once (each apply keeps them, `preserve()`):
   `railway variables --service web --set JWT_SECRET=$(openssl rand -base64 48)`, and as needed `CRON_SECRET`,
   `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `SUPER_ADMIN_EMAILS`, `APP_URL`.
3. Generate the service's domain (Settings → Networking), then redeploy so the build sees `RAILWAY_PUBLIC_DOMAIN`.
4. The first user: `railway run --service web npm run user:create -- --email … --password '…' --role admin`
   (or sign in with Google as one of `SUPER_ADMIN_EMAILS`).

## Not on Railway (yet)

- The agent worker (`npm run agent`): it asks the Claude Code CLI for decisions, so its container needs `claude`
  and a login (an `ANTHROPIC_API_KEY` or a `CLAUDE_CODE_OAUTH_TOKEN`). Same repository, start `npm run agent`, no
  domain, the same `DATABASE_URL`.
- The server trainer (`npm run trainer`): ~300 MB per game thread; trainings run in people's /lab tabs instead.
