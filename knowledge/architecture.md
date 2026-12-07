# Architecture

```
browser ──► nginx /projects/armata ──► next (standalone, :3022)
                                              │
                                              ├─ src/proxy.ts            every request: access table, CSRF, rate limit, session
                                              ├─ src/app/**/page.tsx     static shells; client components read the store
                                              ├─ src/app/api/**/route.ts thin: Zod in → service → Zod out
                                              └─ src/services/server/*   the only Drizzle callers ──► Postgres 17
```

## Request path

1. **Proxy** (`src/proxy.ts`, Node runtime) matches the path (without the base path) against
   `routesTable` in `src/routes-control.ts`. No match → 404; method not listed → 405. Then the rule's rate
   limit, the CSRF check for POST/PUT/PATCH/DELETE, and for non-public rules the session (looked up in the database), role and
   optional `resourceValidator`. Every response gets a CSRF cookie if the browser has none. Each denial logs
   `request denied`: 404/405 (scanners probing `/.env`, `/config.json`, `POST /`…) at debug, the rest as warnings
   (#444). `src/app/robots.txt` is served outside the proxy, like the icons.
2. **Route handler** (`withRoute`) parses input with the schema from `src/schemas/api`, calls a service,
   and returns `jsonResponse(ResponseSchema, data)`. Thrown `AppError`s become
   `{ error: { code, message, issues? } }` with their status; anything else is logged and becomes a 500.
   Next's own control-flow errors are rethrown (`unstable_rethrow`).
3. **Service** (`src/services/server/*Service.ts`) holds the logic and the SQL (Drizzle over a `pg` pool,
   `src/lib/db`). Mutating functions are wrapped in `withAuditLog`.

## Client path

Component → action (`src/store/actions`) → API client (`src/services/client`, extends `BaseApiClient`) →
handler (`src/store/handlers`) writes the result into a `$subject` (`src/store/subjects.ts`) → components
re-render through `useDeepSubject`. Actions receive `navigate` (the component's `router.replace`) so
they decide where to go without importing Next.

**API console.** `BaseApiClient` reports every call (start, then status, duration, bodies) through
`src/services/client/api-call-events.ts`. Bodies are masked first: keys like password/token/secret/apiKey
show `••••`. Reporting happens in the browser only, and calls made before the console mounts are replayed.
`startApiConsole()` (`src/store/actions/console.ts`) records them into `$console`, keeping the latest 200.
`ApiConsole` (`src/components/layout/api-console.tsx`, mounted in the root layout) is the bottom bar that
opens into the list, with filter, clear and per-call details. It is fixed to the viewport. The body
reserves `--api-console-height` (globals.css) for it, and full-height views subtract it from their
`100dvh`. A call that skips `BaseApiClient` won't show up: use an API client.

**Browser extension.** `extension/` is a second client (the Commander chat over the game on armata.game). It
calls only `/api/ext/*` with a bearer extension token (`knowledge/auth-flow.md`), through its background worker,
and parses answers with the same `src/schemas/api` schemas. Built by `npm run extension:build` (part of `build`).

## Configuration

`src/lib/env.ts` (server, `server-only`) is parsed when the server boots (`src/instrumentation.ts`) and
exits on a bad environment (`src/instrumentation-node.ts`). The base path is a build-time value: `NEXT_BASE_PATH` → `next.config.ts`
`basePath` and `env.APP_BASE_PATH` → `src/lib/public-env.ts`, used by `withBasePath()`, the API clients
and the cookie path.

## Build and deploy

`npm run build` = migrate, `next build` (`output: "standalone"`), then `scripts/copy-standalone-assets.mjs`
puts `.next/static` and `public/` into `.next/standalone`. `npm start` = migrate, then
`scripts/railway-start.mjs`: `.next/standalone/server.js` (PORT defaults to 3022, every interface) and, on Railway or
with `AGENT_WORKER=on`, the agent worker beside it (#443; on Railway the build first fetches the decoder, the
simulation and the Claude Code CLI: `scripts/railway-fetch.mjs`, [railway.md](railway.md)). `SKIP_MIGRATIONS=1`
skips the migrate step (e.g. an image build without a database).

## Tests

- vitest, colocated `*.test.ts`, node environment. `server-only` is stubbed (`vitest.config.mts`).
- Services run against PGlite (in-memory Postgres) migrated with the real `migrations/`
  (`src/test/pglite.ts` + `vi.mock("@/lib/db", …)`).
- `src/proxy.test.ts` drives the real proxy with `NextRequest`s.
- Playwright (`e2e/`): home, protected redirect, failed and successful login, logout, on a desktop
  and a mobile device. `e2e/global-setup.ts` signs the smoke account in via `npm run session:create` (Google is the only way in).
