# Data model

Source of truth: `src/lib/db/schema.ts` (Drizzle). Migrations: `migrations/` (drizzle-kit, numbered,
committed, applied by `scripts/migrate.mjs`; drizzle tracks them in `drizzle.__drizzle_migrations`).

## users

| column | type | notes |
|---|---|---|
| `id` | uuid PK | `gen_random_uuid()` |
| `email` | text, unique (`users_email_unique`) | stored lower-cased; CHECK `users_email_lowercase` enforces it |
| `password_hash` | text, nullable | bcrypt, cost 12 (`src/lib/auth/password.ts`); never leaves the server; null for Google-only accounts |
| `google_sub` | text, nullable, unique (`users_google_sub_unique`) | Google's account id, set on the first Google sign-in (`upsertGoogleUser`) |
| `role` | enum `user_role` (`admin`, `user`) | default `user`; values from `src/schemas/common/roles.ts` (shared with Zod) |
| `created_at` | timestamptz | default `now()` |
| `updated_at` | timestamptz | default `now()`, bumped by Drizzle (`$onUpdate`) on every update |

API shape: `PublicUserSchema` (`src/schemas/entities/user.ts`): `id, email, role, createdAt, updatedAt`
(ISO strings), built by `toPublicUser()` in `usersService`.

## agents, battles, decisions (Armata)

See `knowledge/armata.md`. `agents` (owner → users, cascade): `name`, `credential` (unique, CHECK 32 hex,
never sent to the browser), `commander` (enum `commander_kind`: claude, scripted), `model`,
`decision_interval_s` (5–300), `enabled`, and the worker's `status` (enum `agent_status`), `status_detail`,
`room`, `last_seen_at`. Status writes keep `updated_at`: the worker restarts an agent when `updated_at` moves.
`battles` (agent → cascade): `room`, `battle`, `address`, `player_id`, `side`, `faction`, `api`, `context`
(jsonb BattleContext), `status` (enum `battle_status`), `result`, `scores`, `started_at`, `ended_at`.
`decisions` (battle → cascade, bigint identity id: the feed's cursor): `tick`, `battle_time_s`, `phase`,
`commander`, `model`, `situation` (jsonb), `snapshot`, `plan`, `rationale`, `orders` (wire), `outcomes`,
`instructions` (jsonb string[], default `[]`: the person's instructions the commander had), `error`, `duration_ms`.
`agent_messages` (agent → cascade, bigint identity id: the chat's cursor): `battle_id` (→ battles, set null;
null = a user line waiting for the next battle, which claims it in `startBattle`), `author` (enum
`message_author`: user, agent), `user_id` (→ users, set null), `body` (CHECK 1–1000 chars), `decision_id`
(→ decisions, set null: for a user line the first decision that read it, for an agent line the decision it
came with), `created_at`.

## api_tokens (browser extension)

`user_id` (→ users, cascade), `name`, `token_hash` (unique, SHA-256 hex of the secret; the secret itself is
shown once and never stored), `hint` (last 4 characters), `created_at`, `last_used_at` (written at most once
a minute), `revoked_at`. See `knowledge/auth-flow.md` ("Extension tokens").

## Changing the schema

1. Edit `src/lib/db/schema.ts` (and the Zod schemas that mirror it).
2. `npm run db:generate -- --name what_changed` → review the SQL in `migrations/`.
3. `npm run migrate` locally; `npm test` (PGlite applies the migrations too).
4. Commit the SQL and `migrations/meta/` together. Never edit an applied migration or the journal; CI
   fails when the schema has changes no migration covers.
