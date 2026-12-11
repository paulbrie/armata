import "server-only";
import { asc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { tnnNetworks, users } from "@/lib/db/schema";
import { withAuditLog } from "@/lib/audit";
import { isSuperAdmin } from "@/lib/auth/super-admin";
import { ForbiddenError } from "@/lib/errors";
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
  });
}

const keyOf = (ownerId: string, name: string, createdAt: Date) => `${ownerId}\u0000${name}\u0000${createdAt.getTime()}`;

/** Rows per INSERT: 11 parameters each, well under Postgres' 65,535 bind parameters (#446). */
const INSERT_CHUNK = 500;

export const importNetworks = withAuditLog(
  "tnn.network.import",
  async (actor: Actor, file: NetworksImportRequest): Promise<NetworksImportResponse> => {
    requireSuperAdmin(actor);
    const emails = [...new Set(file.networks.map((network) => network.ownerEmail))];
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
    if (values.length) {
      await db.transaction(async (tx) => {
        for (let start = 0; start < values.length; start += INSERT_CHUNK) await tx.insert(tnnNetworks).values(values.slice(start, start + INSERT_CHUNK));
      });
    }
    return { imported: values.length, skipped, toImporter };
  },
  { describe: ([actor, file], result) => ({ userId: actor.sub, networks: file.networks.length, ...result }) },
);
