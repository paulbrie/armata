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

## Changing the schema

1. Edit `src/lib/db/schema.ts` (and the Zod schemas that mirror it).
2. `npm run db:generate -- --name what_changed` → review the SQL in `migrations/`.
3. `npm run migrate` locally; `npm test` (PGlite applies the migrations too).
4. Commit the SQL and `migrations/meta/` together. Never edit an applied migration or the journal; CI
   fails when the schema has changes no migration covers.
