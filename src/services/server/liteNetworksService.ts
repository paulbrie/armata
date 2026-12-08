import "server-only";
import { and, count, desc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { liteNetworks, type LiteNetworkRow } from "@/lib/db/schema";
import { withAuditLog } from "@/lib/audit";
import { ConflictError, NotFoundError } from "@/lib/errors";
import type { SessionClaims } from "@/schemas/common/auth";
import { LiteNetworkSummarySchema, type LiteNetworkResponse, type LiteNetworkSummary } from "@/schemas/api/lite";
import { LiteSaveSchema, type LiteSave } from "@/schemas/entities/lite";

/**
 * /lite's networks saved on the server: the save the page's Export writes, kept under a name, so it follows its owner
 * from one computer to another. Only their owner lists, loads or deletes them (another's answers 404).
 */

type Viewer = Pick<SessionClaims, "sub">;

/** saves kept per person at most (delete one to save another) */
export const LITE_SAVES_MAX = 100;

// a few numbers out of the save, read in the database (a list never carries the networks themselves)
const SUMMARY_COLUMNS = {
  id: liteNetworks.id,
  name: liteNetworks.name,
  generation: liteNetworks.generation,
  hidden: liteNetworks.hidden,
  createdAt: liteNetworks.createdAt,
  units: sql<number>`(select coalesce(sum(value::int), 0) from jsonb_each_text(${liteNetworks.save}->'config'->'blue'))`.mapWith(Number),
  wins: sql<number | null>`(${liteNetworks.save}->'history'->-1->>'wins')::int`,
  maps: sql<number | null>`(${liteNetworks.save}->'history'->-1->>'maps')::int`,
};

type SummaryRow = Pick<LiteNetworkRow, "id" | "name" | "generation" | "hidden" | "createdAt"> & { units: number; wins: number | null; maps: number | null };

const summaryOf = (row: SummaryRow): LiteNetworkSummary => LiteNetworkSummarySchema.parse({ ...row, createdAt: row.createdAt.toISOString() });

/** The viewer's saves, newest first. */
export async function listLiteNetworks(viewer: Viewer): Promise<LiteNetworkSummary[]> {
  const rows = await db.select(SUMMARY_COLUMNS).from(liteNetworks).where(eq(liteNetworks.ownerId, viewer.sub)).orderBy(desc(liteNetworks.createdAt));
  return rows.map(summaryOf);
}

async function summaryById(id: string): Promise<LiteNetworkSummary> {
  const [row] = await db.select(SUMMARY_COLUMNS).from(liteNetworks).where(eq(liteNetworks.id, id)).limit(1);
  return summaryOf(row!);
}

async function ownRow(viewer: Viewer, id: string): Promise<LiteNetworkRow> {
  const [row] = await db
    .select()
    .from(liteNetworks)
    .where(and(eq(liteNetworks.id, id), eq(liteNetworks.ownerId, viewer.sub)))
    .limit(1);
  if (!row) throw new NotFoundError("Saved networks not found");
  return row;
}

/** One save, whole: what the page loads (one kept before a newer save version, brought up to it as Import does). */
export async function getLiteNetwork(viewer: Viewer, id: string): Promise<LiteNetworkResponse> {
  const row = await ownRow(viewer, id);
  return { network: await summaryById(row.id), save: LiteSaveSchema.parse(row.save) };
}

export const saveLiteNetwork = withAuditLog(
  "lite.network.save",
  async (viewer: Viewer, input: { name: string; save: LiteSave }): Promise<LiteNetworkSummary> => {
    const [{ kept }] = await db.select({ kept: count() }).from(liteNetworks).where(eq(liteNetworks.ownerId, viewer.sub));
    if (kept >= LITE_SAVES_MAX) throw new ConflictError(`At most ${LITE_SAVES_MAX} saves: delete one first`);
    const [row] = await db
      .insert(liteNetworks)
      .values({ ownerId: viewer.sub, name: input.name, generation: input.save.generation, hidden: input.save.config.hidden, save: input.save })
      .returning({ id: liteNetworks.id });
    return summaryById(row!.id);
  },
  { describe: ([viewer, input]) => ({ userId: viewer.sub, name: input.name, generation: input.save.generation }) },
);

export const deleteLiteNetwork = withAuditLog(
  "lite.network.delete",
  async (viewer: Viewer, id: string): Promise<void> => {
    await ownRow(viewer, id);
    await db.delete(liteNetworks).where(eq(liteNetworks.id, id));
  },
  { describe: ([viewer, id]) => ({ userId: viewer.sub, liteNetworkId: id }) },
);
