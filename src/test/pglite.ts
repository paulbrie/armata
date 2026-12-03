import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/lib/db/schema";

const migrationsFolder = fileURLToPath(new URL("../../migrations", import.meta.url));

/**
 * An in-memory Postgres (PGlite) with the real migrations applied: service tests run their actual SQL
 * against it, and the migrations themselves get exercised on every run.
 *
 *   vi.mock("@/lib/db", async () => ({ db: await createTestDb() }));
 */
export async function createTestDb() {
  const client = new PGlite();
  const db = drizzle({ client, schema });
  await migrate(db, { migrationsFolder });
  return db;
}
