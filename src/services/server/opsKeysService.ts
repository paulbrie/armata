import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { withAuditLog } from "@/lib/audit";
import { db } from "@/lib/db";
import { peerKeys } from "@/lib/db/schema";
import { ConflictError, ForbiddenError, NotFoundError, UnauthorizedError, UnavailableError, ValidationError } from "@/lib/errors";
import { PeerNameSchema } from "@/schemas/entities/peer";

const ops = eq(peerKeys.scope, "ops");
const digest = (key: string) => createHash("sha256").update(key).digest();
// The unique name index is shared. A colon cannot occur in a peer handle.
function handle(name: string) {
  if (!PeerNameSchema.safeParse(name).success) throw new ValidationError("Use 2-31 lowercase letters, digits or dashes, starting with a letter or digit");
  return `ops:${name}`;
}

export const createOpsKey = withAuditLog("ops.key.create", async (name: string) => {
  const key = `aop_${randomBytes(32).toString("base64url")}`;
  const keyHash = "ops:" + digest(key).toString("hex");
  const rows = await db.insert(peerKeys).values({ name: handle(name), scope: "ops", keyHash })
    .onConflictDoNothing().returning({ id: peerKeys.id });
  if (!rows.length) {
    const renewed = await db.update(peerKeys).set({ keyHash, createdAt: new Date(), revokedAt: null })
      .where(and(ops, eq(peerKeys.name, handle(name)), isNotNull(peerKeys.revokedAt))).returning({ id: peerKeys.id });
    if (!renewed.length) throw new ConflictError("Revoke the existing ops key first");
  }
  return key;
}, { describe: ([name]) => ({ name }) });

export const revokeOpsKey = withAuditLog("ops.key.revoke", async (name: string) => {
  const rows = await db.update(peerKeys).set({ revokedAt: new Date() })
    .where(and(ops, eq(peerKeys.name, handle(name)), isNull(peerKeys.revokedAt))).returning({ id: peerKeys.id });
  if (!rows.length) throw new NotFoundError("No active ops key with that name");
}, { describe: ([name]) => ({ name }) });

export async function listOpsKeys() {
  const rows = await db.select({ name: peerKeys.name, createdAt: peerKeys.createdAt, revokedAt: peerKeys.revokedAt })
    .from(peerKeys).where(ops);
  return rows.map((row) => ({ ...row, name: row.name.slice(4) }));
}

export async function authenticateOps(headers: Headers, identify: (name: string) => void = () => {}) {
  const bearer = headers.get("authorization")?.match(/^Bearer\s+(\S{1,200})$/i)?.[1];
  const key = bearer ?? headers.get("x-api-key")?.trim();
  if (!key || key.length > 200) throw new UnauthorizedError("Send an operations key as Authorization: Bearer <key>");
  const hash = digest(key);
  // Pre-scope peer readers only look up bare SHA-256 hex.
  const prefix = key.startsWith("aop_") ? "ops:" : "";
  const [row] = await db.select().from(peerKeys).where(eq(peerKeys.keyHash, prefix + hash.toString("hex")))
    .catch(() => { throw new UnavailableError("Database unavailable for key verification"); });
  const expected = row ? Buffer.from(row.keyHash.slice(prefix.length), "hex") : Buffer.alloc(32);
  if (!timingSafeEqual(hash, expected) || !row) throw new UnauthorizedError("Unknown operations key");
  identify(row.name);
  if (row.revokedAt) throw new UnauthorizedError("This key was revoked");
  if (row.scope !== "ops") throw new ForbiddenError("Peer keys cannot access operations diagnostics");
  if (!bearer) throw new UnauthorizedError("Send the operations key as Authorization: Bearer <key>");
  return row.name;
}
