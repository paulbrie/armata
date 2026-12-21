import "server-only";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/lib/env";
import { opsLogs, opsWorker } from "@/lib/db/schema";
import type { LogRow } from "@/lib/ops/sink";

// Dedicated, lazy single connection. Never report failures through pino or queue behind app queries.
const pool = new Pool({ connectionString: env.DATABASE_URL, max: 1, allowExitOnIdle: true, connectionTimeoutMillis: 2000, statement_timeout: 3000 });
pool.on("error", () => {});
const store = drizzle(pool);

export async function appendOpsLogs(rows: LogRow[], target = store) {
  await target.transaction(async (tx) => {
    // Serialize the two writers so pruning sees the previous committed batch.
    await tx.execute(sql`select pg_advisory_xact_lock(738241)`);
    await tx.insert(opsLogs).values(rows);
    await tx.execute(sql`delete from ops_logs where time < now() - interval '24 hours'
      or (time, id) <= (select time, id from ops_logs order by time desc, id desc offset 20000 limit 1)`);
  });
}

export async function publishWorker(snapshot: unknown, target = store) {
  // A restarted worker may wait a long time for the next duel. Keep the last observation until then.
  await target.insert(opsWorker).values({ id: 1, seen: new Date(), snapshot }).onConflictDoUpdate({
    target: opsWorker.id,
    set: {
      seen: sql`excluded.seen`,
      snapshot: sql`case when excluded.snapshot->'build' = 'null'::jsonb
        then excluded.snapshot || jsonb_build_object('build', ${opsWorker.snapshot}->'build')
        else excluded.snapshot end`,
    },
  });
}
