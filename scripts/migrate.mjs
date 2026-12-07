/**
 * Applies the drizzle-kit migrations in migrations/ (numbered SQL + meta/_journal.json, both generated
 * by `npm run db:generate`, never edited by hand). Runs before `next build` and before start.
 *
 * Holds a Postgres advisory lock for the whole run, so two deploys starting at once apply each
 * migration exactly once (the second waits, then finds nothing to do). Drizzle records what it
 * applied in drizzle.__drizzle_migrations and runs each migration in a transaction.
 *
 *   DATABASE_URL     required (`npm run migrate` loads .env; an exported variable wins)
 *   SKIP_MIGRATIONS  set to 1 to skip (e.g. building an image with no database reachable)
 *   --build          (`npm run build`) also skip, with a warning, when the database is on Railway's private network
 *                    (`*.railway.internal`) and its name doesn't resolve: Railway builds can't reach it (#431), and
 *                    the migrations run before the deploy goes live instead (pre-deploy `npm run migrate`, or
 *                    `npm start`). Anywhere else, and outside a build, a database that can't be reached still fails.
 */
import { fileURLToPath } from "node:url";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const LOCK_KEY = 2_786_282_022; // any constant bigint unique to this app's database
const migrationsFolder = fileURLToPath(new URL("../migrations", import.meta.url));

if (process.env.SKIP_MIGRATIONS === "1") {
  console.log("[migrate] SKIP_MIGRATIONS=1, skipping");
  process.exit(0);
}

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("[migrate] DATABASE_URL is not set (copy .env.example to .env, or export it)");
  process.exit(1);
}

const client = new pg.Client({ connectionString: url, application_name: "armata:migrate" });

const atBuild = process.argv.includes("--build");

/** A Railway database seen from a Railway build: its private name only resolves once the service runs. */
function unreachableFromBuild(error) {
  if (!atBuild) return false;
  const code = error && typeof error === "object" && "code" in error ? error.code : null;
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  return host.endsWith(".railway.internal") && (code === "ENOTFOUND" || code === "EAI_AGAIN");
}

try {
  await client.connect();
} catch (error) {
  if (unreachableFromBuild(error)) {
    console.warn(`[migrate] ${new URL(url).hostname} isn't reachable while Railway builds: skipping, the migrations run before the deploy starts`);
    process.exit(0);
  }
  console.error(`[migrate] cannot connect to the database: ${error instanceof Error ? error.message : error}`);
  console.error("[migrate] is Postgres up? `docker compose up -d`");
  process.exit(1);
}

let exitCode = 0;
try {
  const startedAt = Date.now();
  await client.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
  // the migrator runs on this same connection, so it runs while we hold the lock
  await migrate(drizzle({ client }), { migrationsFolder });
  const { rows } = await client.query(
    "SELECT count(*)::int AS applied FROM drizzle.__drizzle_migrations",
  );
  console.log(`[migrate] up to date: ${rows[0].applied} migration(s) applied (${Date.now() - startedAt} ms)`);
} catch (error) {
  console.error(`[migrate] failed: ${error instanceof Error ? error.message : error}`);
  exitCode = 1;
} finally {
  await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => {});
  await client.end();
}
process.exit(exitCode);
