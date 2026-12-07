# armata

Watch Claude play [Armata](https://www.armata.game): you start a game on armata.game itself (`/play` says how), and
`/play`'s drawer shows every decision the AI makes (its rationale, the orders it sent, and how the game answered). The AI plays
through Armata's AI API, driven by Claude Code's CLI (`claude -p`) from a worker process. Details:
[knowledge/armata.md](knowledge/armata.md). The **Lab** trains tiny neural networks to command a side, on Armata's
own simulation against its built-in AI, and hands the best ones to an AI to play online:
[knowledge/tnn.md](knowledge/tnn.md).

Next.js 16 full-stack app: App Router, TypeScript (strict), Tailwind v4 + shadcn/ui, `subjecto` store,
Postgres 17 + Drizzle, Zod, Google sign-in with database sessions, pino, vitest + Playwright.

## Quick start

Requires Node 24 (`nvm use`) and Docker.

```bash
cp .env.example .env          # then set AUTH_GOOGLE_ID / AUTH_GOOGLE_SECRET and SUPER_ADMIN_EMAILS
npm install
docker compose up -d && npm run migrate && npm run dev
```

Open http://localhost:3022/projects/armata (set `NEXT_BASE_PATH=` empty in `.env` to serve at the root) and sign in
with Google: an email in `SUPER_ADMIN_EMAILS` is let in as admin, anyone else waits for an admin (`/admin/users`), or
`npm run user:create -- --email someone@example.com [--role admin]` authorises them beforehand.

## Playing Armata

```bash
npm run armata:fetch          # Armata's stream decoder → vendor/armata-client/ (again when the game updates)
npm run agent                 # the agent worker: plays every enabled AI (needs `claude` logged in)
```

1. Sign in, open **Play**, and in the game frame open **Developer (Your AIs)**: add an AI and copy its credential.
2. **Agents**: paste the credential (commander: Claude CLI, model e.g. `sonnet`).
3. In the game frame: host a room, seat your AI, give the other side the built-in AI, ready, start. Or without
   the game page: `npm run agent:host -- --agent <id> --minutes 10`.
4. Watch the drawer. `npm run agent:try` asks Claude for one decision on a recorded situation (no game needed).

## Training tiny nets

```bash
npm run armata:fetch -- --sim # Armata's simulation as a command line → vendor/armata-sim/ (~100 MB)
npm run trainer               # plays the queued trainings, one at a time, its games in parallel
```

1. **Lab**: start a training (network size, generations, variations, game length…). The trainer plays it; the
   chart grows a point per generation (the exam's fitness, the variations' mean and best).
2. Keep the best network under a name.
3. **Agents**: set an AI's commander to *Tiny net* and pick the network; it plays online like any other.

## Scripts

- `npm run dev` / `npm run build` / `npm start` (build and start apply migrations first; start runs the standalone server on :3022, and on Railway the agent worker beside it)
- `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:e2e`
- `npm run db:generate` (new migration from `src/lib/db/schema.ts`), `npm run migrate`, `npm run db:studio`
- `docker compose --profile tools up -d` adds pgAdmin (http://localhost:5561) and MailHog (http://localhost:5562)

## Endpoints

| | |
|---|---|
| `GET /api/health` | `{ status, checks.database }`, 200 or 503 |
| `GET /api/auth/google?next=` · `GET /api/auth/callback/google` | Google sign-in (the only one) → a session cookie |
| `POST /api/auth/logout` | deletes the session, clears its cookie |
| `GET /api/auth/me` | `{ user }` (signed in) |
| `GET /api/agents` · `POST /api/agents` | the user's Armata AIs · connect one `{ name, credential, commander, model?, decisionIntervalS }` |
| `PATCH /api/agents/:id` · `DELETE /api/agents/:id` | change (`enabled`, `commander`, `model`, …) · disconnect (owner or admin) |
| `GET /api/agents/:id/feed?after=<decision id>` | `{ agent, battle, decisions }`: the latest battle, decisions after the cursor |
| `GET /api/trainings` · `POST /api/trainings` | the user's tiny-net trainings · queue one `{ name, config, fromNetworkId? }` |
| `GET /api/trainings/:id` · `DELETE /api/trainings/:id` | one with its chart · delete (not while running) |
| `POST /api/trainings/:id/actions` | `{ action: "stop" }` · `{ action: "resume", generations? }` · `{ action: "keep", name }` (→ the kept network) |
| `GET /api/networks` · `PATCH /api/networks/:id` · `DELETE /api/networks/:id` | kept networks (with weights) · rename · delete |

Mutating requests need the `x-csrf-token` header (the value of the `armata_csrf` cookie).

Conventions for contributors and agents: [CLAUDE.md](CLAUDE.md). Architecture notes: [knowledge/](knowledge/).
