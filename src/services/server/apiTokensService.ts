import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull, lt, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { apiTokens, users, type ApiTokenRow } from "@/lib/db/schema";
import { withAuditLog } from "@/lib/audit";
import { ConflictError, NotFoundError, UnauthorizedError } from "@/lib/errors";
import type { SessionClaims } from "@/schemas/common/auth";
import type { Role } from "@/schemas/common/roles";
import {
  API_TOKEN_PREFIX,
  ApiTokenSecretSchema,
  CreateApiTokenInputSchema,
  PublicApiTokenSchema,
  type CreateApiTokenInput,
  type PublicApiToken,
} from "@/schemas/entities/api-token";

/**
 * Extension tokens: what the browser extension (the chat over the game) sends as `Authorization: Bearer`.
 * 32 random bytes; only their SHA-256 is stored, so a database leak gives nothing usable. They open the
 * /api/ext/* routes only (each handler calls `requireApiToken`), as their user, until revoked.
 */

type Viewer = Pick<SessionClaims, "sub" | "role">;

/** Live tokens a user may hold at once. */
export const MAX_TOKENS = 10;
/** lastUsedAt is written at most this often per token (every feed poll would be a write otherwise). */
const TOUCH_MS = 60_000;

const hashOf = (secret: string) => createHash("sha256").update(secret).digest("hex");

export function toPublicApiToken(row: ApiTokenRow): PublicApiToken {
  return PublicApiTokenSchema.parse({
    id: row.id,
    name: row.name,
    hint: row.hint,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  });
}

export async function listApiTokens(viewer: Viewer): Promise<PublicApiToken[]> {
  const rows = await db
    .select()
    .from(apiTokens)
    .where(and(eq(apiTokens.userId, viewer.sub), isNull(apiTokens.revokedAt)))
    .orderBy(desc(apiTokens.createdAt));
  return rows.map(toPublicApiToken);
}

export const createApiToken = withAuditLog(
  "token.create",
  async (viewer: Viewer, input: CreateApiTokenInput): Promise<{ token: PublicApiToken; secret: string }> => {
    const { name } = CreateApiTokenInputSchema.parse(input);
    const live = await listApiTokens(viewer);
    if (live.length >= MAX_TOKENS) throw new ConflictError(`You have ${MAX_TOKENS} tokens already: revoke one first`);
    const secret = `${API_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
    const [row] = await db
      .insert(apiTokens)
      .values({ userId: viewer.sub, name, tokenHash: hashOf(secret), hint: secret.slice(-4) })
      .returning();
    return { token: toPublicApiToken(row), secret };
  },
  { describe: ([viewer], result) => ({ userId: viewer.sub, tokenId: result?.token.id }) },
);

export const revokeApiToken = withAuditLog(
  "token.revoke",
  async (viewer: Viewer, id: string): Promise<void> => {
    const [row] = await db
      .update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, viewer.sub), isNull(apiTokens.revokedAt)))
      .returning({ id: apiTokens.id });
    if (!row) throw new NotFoundError("Token not found");
  },
  { describe: ([viewer, id]) => ({ userId: viewer.sub, tokenId: id }) },
);

export interface TokenViewer {
  sub: string;
  role: Role;
  email: string;
}

/** The `Authorization: Bearer …` of a request, or null. */
export function bearerOf(request: Request): string | null {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match ? match[1]! : null;
}

/** The user a request's extension token stands for; 401 when it's missing, malformed, unknown or revoked. */
export async function requireApiToken(request: Request): Promise<TokenViewer> {
  const secret = ApiTokenSecretSchema.safeParse(bearerOf(request));
  if (!secret.success) throw new UnauthorizedError("Paste a valid extension token (Agents page → Browser extension)");
  const [row] = await db
    .select({ id: apiTokens.id, userId: users.id, role: users.role, email: users.email })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    // #430: a token stops with its account's access
    .where(and(eq(apiTokens.tokenHash, hashOf(secret.data)), isNull(apiTokens.revokedAt), eq(users.status, "approved")))
    .limit(1);
  if (!row) throw new UnauthorizedError("This extension token was revoked or never existed: create a new one on the Agents page");
  const now = new Date();
  await db
    .update(apiTokens)
    .set({ lastUsedAt: now })
    .where(and(eq(apiTokens.id, row.id), or(isNull(apiTokens.lastUsedAt), lt(apiTokens.lastUsedAt, new Date(now.getTime() - TOUCH_MS)))));
  return { sub: row.userId, role: row.role, email: row.email };
}
