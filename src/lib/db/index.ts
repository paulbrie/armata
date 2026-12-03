import "server-only";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/lib/env";
import * as schema from "./schema";

// One pool per process (kept on globalThis so dev hot reloads don't open a new one each time).
// Connections open lazily, on the first query.
const globalForDb = globalThis as unknown as { __armataPool?: Pool };

const pool = globalForDb.__armataPool ?? new Pool({ connectionString: env.DATABASE_URL, max: 10 });
if (env.NODE_ENV !== "production") globalForDb.__armataPool = pool;

export const db = drizzle({ client: pool, schema });
export type Database = typeof db;
