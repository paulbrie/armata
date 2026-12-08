import "server-only";
import { and, count, desc, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { liteNetworks, type LiteNetworkRow } from "@/lib/db/schema";
import { withAuditLog } from "@/lib/audit";
import { ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import type { SessionClaims } from "@/schemas/common/auth";
import { LiteNetworkSummarySchema, type HomeLiteNetworkResponse, type LiteNetworkResponse, type LiteNetworkSummary } from "@/schemas/api/lite";
import { LiteSaveSchema, type LiteSave } from "@/schemas/entities/lite";

/**
 * /lite's networks saved on the server: the save the page's Export writes, kept under a name, so it follows its owner
 * from one computer to another. Only their owner lists, loads or deletes them (another's answers 404).
 * #667: an admin may show one of theirs on the home page (its battle plays those networks for West); one at a time,
 * read by anyone (`getHomeLiteNetwork`).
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
  home: sql<boolean>`${liteNetworks.homeAt} is not null`.mapWith(Boolean),
  units: sql<number>`(select coalesce(sum(value::int), 0) from jsonb_each_text(${liteNetworks.save}->'config'->'blue'))`.mapWith(Number),
  wins: sql<number | null>`(${liteNetworks.save}->'history'->-1->>'wins')::int`,
  maps: sql<number | null>`(${liteNetworks.save}->'history'->-1->>'maps')::int`,
};

type SummaryRow = Pick<LiteNetworkRow, "id" | "name" | "generation" | "hidden" | "createdAt"> & { home: boolean; units: number; wins: number | null; maps: number | null };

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

/**
 * #667: shows one of an admin's own saves on the home page (`home` true), in place of the one shown before, or stops
 * showing it (false: the home page's battle goes back to plain rules).
 */
export const setHomeLiteNetwork = withAuditLog(
  "lite.network.home",
  async (viewer: Pick<SessionClaims, "sub" | "role">, id: string, home: boolean): Promise<LiteNetworkSummary> => {
    if (viewer.role !== "admin") throw new ForbiddenError("Only admins choose the home page's networks");
    const row = await ownRow(viewer, id);
    await db.transaction(async (tx) => {
      if (home) await tx.update(liteNetworks).set({ homeAt: null }).where(isNotNull(liteNetworks.homeAt));
      await tx
        .update(liteNetworks)
        .set({ homeAt: home ? new Date() : null })
        .where(eq(liteNetworks.id, row.id));
    });
    return summaryById(row.id);
  },
  { describe: ([viewer, id, home]) => ({ userId: viewer.sub, liteNetworkId: id, home }) },
);

/** #667: the save the home page plays (anyone may read it: its name and networks, never its owner), or none. */
export async function getHomeLiteNetwork(): Promise<HomeLiteNetworkResponse> {
  const [row] = await db
    .select({ id: liteNetworks.id, save: liteNetworks.save })
    .from(liteNetworks)
    .where(isNotNull(liteNetworks.homeAt))
    .orderBy(desc(liteNetworks.homeAt))
    .limit(1);
  if (!row) return { network: null, save: null };
  const { name, generation, hidden, wins, maps } = await summaryById(row.id);
  return { network: { name, generation, hidden, wins, maps }, save: LiteSaveSchema.parse(row.save) };
}
