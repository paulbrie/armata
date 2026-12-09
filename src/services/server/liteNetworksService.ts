import "server-only";
import { and, count, desc, eq, isNotNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { liteNetworks, users, type LiteNetworkRow } from "@/lib/db/schema";
import { withAuditLog } from "@/lib/audit";
import { ConflictError, ForbiddenError, NotFoundError } from "@/lib/errors";
import type { SessionClaims } from "@/schemas/common/auth";
import { LiteNetworkSummarySchema, type HomeLiteNetwork, type HomeLiteSaveResponse, type LiteNetworkResponse, type LiteNetworkSummary } from "@/schemas/api/lite";
import { LiteSaveSchema, TINY_SAVE_VERSION, type LiteSave } from "@/schemas/entities/lite";

/**
 * /lite's networks saved on the server: the save the page's Export writes, kept under a name, so it follows its owner
 * from one computer to another. Only their owner lists, loads or deletes them (another's answers 404).
 * #667: an admin may show theirs on the home page, read by anyone (`listHomeLiteNetworks`, `getHomeLiteSave`): #669, its
 * battle picks two of them to fight each other.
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
  version: sql<number>`coalesce((${liteNetworks.save}->>'version')::int, 0)`.mapWith(Number),
};

type SummaryRow = Pick<LiteNetworkRow, "id" | "name" | "generation" | "hidden" | "createdAt"> & { home: boolean; units: number; wins: number | null; maps: number | null; version: number };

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
    // counted and kept in one transaction, its owner's row locked: saves sent at once can't pass the limit together
    const id = await db.transaction(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, viewer.sub)).for("update");
      const [{ kept }] = await tx.select({ kept: count() }).from(liteNetworks).where(eq(liteNetworks.ownerId, viewer.sub));
      if (kept >= LITE_SAVES_MAX) throw new ConflictError(`At most ${LITE_SAVES_MAX} saves: delete one first`);
      const [row] = await tx
        .insert(liteNetworks)
        .values({ ownerId: viewer.sub, name: input.name, generation: input.save.generation, hidden: input.save.config.hidden, save: input.save })
        .returning({ id: liteNetworks.id });
      return row!.id;
    });
    return summaryById(id);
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

/** #669: the most saves the home page offers (the latest shown) */
export const HOME_SAVES_MAX = 8;

/**
 * #667: shows one of an admin's own saves on the home page (`home` true), or stops showing it. #669: beside the others
 * shown (the home page's battle picks two of them).
 */
export const setHomeLiteNetwork = withAuditLog(
  "lite.network.home",
  async (viewer: Pick<SessionClaims, "sub" | "role">, id: string, home: boolean): Promise<LiteNetworkSummary> => {
    if (viewer.role !== "admin") throw new ForbiddenError("Only admins choose the home page's networks");
    const row = await ownRow(viewer, id);
    await db
      .update(liteNetworks)
      .set({ homeAt: home ? new Date() : null })
      .where(eq(liteNetworks.id, row.id));
    return summaryById(row.id);
  },
  { describe: ([viewer, id, home]) => ({ userId: viewer.sub, liteNetworkId: id, home }) },
);

const homeOf = ({ id, name, generation, hidden, wins, maps }: LiteNetworkSummary): HomeLiteNetwork => ({ id, name, generation, hidden, wins, maps });

/** #669: the saves the home page shows (anyone may read them: names and numbers, never their owner), latest shown first. */
export async function listHomeLiteNetworks(): Promise<HomeLiteNetwork[]> {
  // #733: only saves the home page's battle can play (Armata's battles', on Lite Sim: after version 3) are listed
  const playable = sql`(${liteNetworks.save}->>'version')::int > ${TINY_SAVE_VERSION}`;
  const rows = await db
    .select(SUMMARY_COLUMNS)
    .from(liteNetworks)
    .where(and(isNotNull(liteNetworks.homeAt), playable))
    .orderBy(desc(liteNetworks.homeAt))
    .limit(HOME_SAVES_MAX);
  return rows.map((row) => homeOf(summaryOf(row)));
}

/** #669: one save the home page shows, with its networks (one not shown, or past the latest `HOME_SAVES_MAX`: not found). */
export async function getHomeLiteSave(id: string): Promise<HomeLiteSaveResponse> {
  const network = (await listHomeLiteNetworks()).find((each) => each.id === id);
  if (!network) throw new NotFoundError("Not on the home page");
  const [row] = await db.select({ save: liteNetworks.save }).from(liteNetworks).where(eq(liteNetworks.id, id)).limit(1);
  if (!row) throw new NotFoundError("Not on the home page");
  // #733: the home page's battle plays Armata's battles on Lite Sim (a save of lite's own simulator isn't listed)
  const save = LiteSaveSchema.safeParse(row.save);
  if (!save.success) throw new NotFoundError("This save can't be read");
  // its training's history stays out (the battle doesn't need it): the networks only, with their settings
  return { network, save: { ...save.data, history: [] } };
}

/** #767, the agent worker: a save a "lite" agent plays, whole (its owner was checked when the agent picked it); null: gone or unreadable. */
export async function getLiteNetworkForAgent(id: string): Promise<{ name: string; save: LiteSave } | null> {
  const [row] = await db.select({ name: liteNetworks.name, save: liteNetworks.save }).from(liteNetworks).where(eq(liteNetworks.id, id)).limit(1);
  if (!row) return null;
  const save = LiteSaveSchema.safeParse(row.save);
  return save.success ? { name: row.name, save: { ...save.data, history: [] } } : null;
}
