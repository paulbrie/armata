import "server-only";
import { asc, count, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { liteNetworks, tnnNetworks, users } from "@/lib/db/schema";
import { withAuditLog } from "@/lib/audit";
import { isSuperAdmin } from "@/lib/auth/super-admin";
import { ForbiddenError, ValidationError } from "@/lib/errors";
import { LiteSaveSchema } from "@/schemas/entities/lite";
import { LITE_SAVES_MAX } from "@/services/server/liteNetworksService";
import { ExamSchema } from "@/schemas/entities/tnn";
import {
  NETWORKS_EXPORT_FORMAT,
  NetworksExportSchema,
  type NetworksExport,
  type NetworksImportRequest,
  type NetworksImportResponse,
} from "@/schemas/api/admin-networks";
import type { SessionClaims } from "@/schemas/common/auth";

/**
 * Super admins (#441): every kept network out of one server and into another (this box's to production), as a file.
 * An owner goes by email: on import, the account with that email here, else the super admin importing. A network
 * already here (same owner, name and creation time) is skipped, so an import can run again; so is one the importer
 * holds, from an import made before its owner had an account here (#445). A large file comes in parts (#446).
 * #945: Training's networks (`lite_networks`) travel in the same file, by the same rules; an owner here keeps at most
 * LITE_SAVES_MAX of them (those beyond are counted as `full`, not imported). Where the home page shows one stays behind.
 */

type Actor = Pick<SessionClaims, "sub" | "email" | "impersonator">;

function requireSuperAdmin(actor: Actor): void {
  if (actor.impersonator || !isSuperAdmin(actor.email)) throw new ForbiddenError("Moving networks between servers is for super admins");
}

export async function exportNetworks(actor: Actor): Promise<NetworksExport> {
  requireSuperAdmin(actor);
  const rows = await db
    .select({ network: tnnNetworks, ownerEmail: users.email })
    .from(tnnNetworks)
    .innerJoin(users, eq(users.id, tnnNetworks.ownerId))
    .orderBy(asc(tnnNetworks.createdAt));
  const lite = await db
    .select({ network: liteNetworks, ownerEmail: users.email })
    .from(liteNetworks)
    .innerJoin(users, eq(users.id, liteNetworks.ownerId))
    .orderBy(asc(liteNetworks.createdAt));
  return NetworksExportSchema.parse({
    format: NETWORKS_EXPORT_FORMAT,
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    networks: rows.map(({ network, ownerEmail }) => ({
      ownerEmail,
      name: network.name,
      hidden: network.hidden,
      inputVersion: network.inputVersion,
      weights: network.weights,
      generation: network.generation,
      exam: network.exam ? ExamSchema.parse(network.exam) : null,
      exposedAt: network.exposedAt?.toISOString() ?? null,
      ownerNamed: network.ownerNamed,
      createdAt: network.createdAt.toISOString(),
    })),
    // a save that can't be read (as the home page's or an agent's answer "This save can't be read") stays behind: on
    // import it would stop the file there
    liteNetworks: lite.filter(({ network }) => LiteSaveSchema.safeParse(network.save).success).map(({ network, ownerEmail }) => ({
      ownerEmail,
      name: network.name,
      save: network.save,
      exposedAt: network.exposedAt?.toISOString() ?? null,
      ownerNamed: network.ownerNamed,
      createdAt: network.createdAt.toISOString(),
    })),
  });
}

const keyOf = (ownerId: string, name: string, createdAt: Date) => `${ownerId}\u0000${name}\u0000${createdAt.getTime()}`;

/** Rows per INSERT: 11 parameters each, well under Postgres' 65,535 bind parameters (#446). */
const INSERT_CHUNK = 500;
/** #945: Training's rows per INSERT (each a save of up to ~1.5 MB) */
const LITE_INSERT_CHUNK = 10;

export const importNetworks = withAuditLog(
  "tnn.network.import",
  async (actor: Actor, file: NetworksImportRequest): Promise<NetworksImportResponse> => {
    requireSuperAdmin(actor);
    const lite = file.liteNetworks ?? [];
    const emails = [...new Set([...file.networks, ...lite].map((network) => network.ownerEmail))];
    const owners = new Map<string, string>();
    if (emails.length) {
      for (const row of await db.select({ id: users.id, email: users.email }).from(users).where(inArray(users.email, emails))) owners.set(row.email, row.id);
    }
    const ownerIds = [...new Set([actor.sub, ...owners.values()])];
    const here = new Set(
      (await db.select({ ownerId: tnnNetworks.ownerId, name: tnnNetworks.name, createdAt: tnnNetworks.createdAt }).from(tnnNetworks).where(inArray(tnnNetworks.ownerId, ownerIds))).map(
        (row) => keyOf(row.ownerId, row.name, row.createdAt),
      ),
    );
    let skipped = 0;
    let toImporter = 0;
    const values: (typeof tnnNetworks.$inferInsert)[] = [];
    for (const network of file.networks) {
      const ownerId = owners.get(network.ownerEmail) ?? actor.sub;
      const createdAt = new Date(network.createdAt);
      const key = keyOf(ownerId, network.name, createdAt);
      // #445: imported before its owner had an account here, it went to the importer, and stays there
      if (here.has(key) || here.has(keyOf(actor.sub, network.name, createdAt))) {
        skipped++;
        continue;
      }
      here.add(key);
      if (!owners.has(network.ownerEmail)) toImporter++;
      values.push({
        ownerId,
        name: network.name,
        hidden: network.hidden,
        inputVersion: network.inputVersion,
        weights: network.weights,
        trainingId: null,
        generation: network.generation,
        exam: network.exam,
        exposedAt: network.exposedAt ? new Date(network.exposedAt) : null,
        // #914: its owner's consent, carried with them (gone to the importer: it would name the importer, so no one)
        ownerNamed: network.ownerNamed === true && owners.has(network.ownerEmail),
        createdAt,
      });
    }
    // #945: Training's, by the same rules; an owner keeps LITE_SAVES_MAX at most
    const liteHere = new Set(
      (await db.select({ ownerId: liteNetworks.ownerId, name: liteNetworks.name, createdAt: liteNetworks.createdAt }).from(liteNetworks).where(inArray(liteNetworks.ownerId, ownerIds))).map(
        (row) => keyOf(row.ownerId, row.name, row.createdAt),
      ),
    );
    const kept = new Map(
      (await db.select({ ownerId: liteNetworks.ownerId, kept: count() }).from(liteNetworks).where(inArray(liteNetworks.ownerId, ownerIds)).groupBy(liteNetworks.ownerId)).map((row) => [
        row.ownerId,
        row.kept,
      ]),
    );
    let full = 0;
    const liteValues: (typeof liteNetworks.$inferInsert)[] = [];
    for (const [index, network] of lite.entries()) {
      const parsed = LiteSaveSchema.safeParse(network.save);
      if (!parsed.success) throw new ValidationError(`Training's network ${index + 1} (“${network.name}”) isn't a save: ${parsed.error.issues[0]?.path.join(".") || "its shape"}`);
      const ownerId = owners.get(network.ownerEmail) ?? actor.sub;
      const createdAt = new Date(network.createdAt);
      const key = keyOf(ownerId, network.name, createdAt);
      if (liteHere.has(key) || liteHere.has(keyOf(actor.sub, network.name, createdAt))) {
        skipped++;
        continue;
      }
      if ((kept.get(ownerId) ?? 0) >= LITE_SAVES_MAX) {
        full++;
        continue;
      }
      liteHere.add(key);
      kept.set(ownerId, (kept.get(ownerId) ?? 0) + 1);
      if (!owners.has(network.ownerEmail)) toImporter++;
      liteValues.push({
        ownerId,
        name: network.name,
        generation: parsed.data.generation,
        hidden: parsed.data.config.hidden,
        save: parsed.data,
        exposedAt: network.exposedAt ? new Date(network.exposedAt) : null,
        ownerNamed: network.ownerNamed === true && owners.has(network.ownerEmail),
        createdAt,
      });
    }
    if (values.length || liteValues.length) {
      await db.transaction(async (tx) => {
        for (let start = 0; start < values.length; start += INSERT_CHUNK) await tx.insert(tnnNetworks).values(values.slice(start, start + INSERT_CHUNK));
        for (let start = 0; start < liteValues.length; start += LITE_INSERT_CHUNK) await tx.insert(liteNetworks).values(liteValues.slice(start, start + LITE_INSERT_CHUNK));
      });
    }
    return { imported: values.length + liteValues.length, skipped, toImporter, full };
  },
  { describe: ([actor, file], result) => ({ userId: actor.sub, networks: file.networks.length, liteNetworks: file.liteNetworks?.length ?? 0, ...result }) },
);
