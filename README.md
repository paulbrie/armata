# armata

Watch Claude play [Armata](https://www.armata.game): the game runs in an iframe on `/play`, and a drawer beside it
shows every decision the AI makes (its rationale, the orders it sent, and how the game answered). The AI plays
through Armata's AI API, driven by Claude Code's CLI (`claude -p`) from a worker process. Details:
[knowledge/armata.md](knowledge/armata.md).

Next.js 16 full-stack app: App Router, TypeScript (strict), Tailwind v4 + shadcn/ui, `subjecto` store,
Postgres 17 + Drizzle, Zod, `jose` JWT sessions, pino, vitest + Playwright.

## Quick start

Requires Node 24 (`nvm use`) and Docker.

```bash
cp .env.example .env          # then set JWT_SECRET: openssl rand -base64 48
npm install
docker compose up -d && npm run migrate && npm run dev
npm run user:create -- --email you@example.com --password 'a long password' --role admin
```

Open http://localhost:3022/projects/armata (set `NEXT_BASE_PATH=` empty in `.env` to serve at the root).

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

## Scripts

- `npm run dev` / `npm run build` / `npm start` (build and start apply migrations first; start runs the standalone server on :3022)
- `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:e2e`
- `npm run db:generate` (new migration from `src/lib/db/schema.ts`), `npm run migrate`, `npm run db:studio`
- `docker compose --profile tools up -d` adds pgAdmin (http://localhost:5561) and MailHog (http://localhost:5562)

## Endpoints

| | |
|---|---|
| `GET /api/health` | `{ status, checks.database }`, 200 or 503 |
| `POST /api/auth/login` | `{ email, password }` → `{ user }` + session cookie |
| `POST /api/auth/logout` | clears the session cookie |
| `GET /api/auth/me` | `{ user }` (signed in) |
| `GET /api/agents` · `POST /api/agents` | the user's Armata AIs · connect one `{ name, credential, commander, model?, decisionIntervalS }` |
| `PATCH /api/agents/:id` · `DELETE /api/agents/:id` | change (`enabled`, `commander`, `model`, …) · disconnect (owner or admin) |
| `GET /api/agents/:id/feed?after=<decision id>` | `{ agent, battle, decisions }`: the latest battle, decisions after the cursor |

Mutating requests need the `x-csrf-token` header (the value of the `armata_csrf` cookie).

Conventions for contributors and agents: [CLAUDE.md](CLAUDE.md). Architecture notes: [knowledge/](knowledge/).
