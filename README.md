# armata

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

Mutating requests need the `x-csrf-token` header (the value of the `armata_csrf` cookie).

Conventions for contributors and agents: [CLAUDE.md](CLAUDE.md). Architecture notes: [knowledge/](knowledge/).
