import "server-only";
import { createHash, randomBytes, randomInt } from "node:crypto";
import { and, asc, eq, gt, isNotNull, isNull, lt, or } from "drizzle-orm";
import { db } from "@/lib/db";
import { labBridges, users, type LabBridgeRow } from "@/lib/db/schema";
import { withAuditLog } from "@/lib/audit";
import { NotFoundError, UnauthorizedError } from "@/lib/errors";
import { bridgeHub } from "@/lib/lab-bridge/hub";
import type { SessionClaims } from "@/schemas/common/auth";
import {
  BRIDGE_CODE_ALPHABET,
  BRIDGE_CODE_MS,
  BRIDGE_TOKEN_PREFIX,
  BridgeAgentNameSchema,
  BridgeCodeSchema,
  BridgeCommandSchema,
  BridgeTokenSchema,
  isPageCommand,
  MAX_BRIDGES,
  PublicLabBridgeSchema,
  type BridgeCommandInput,
  type PublicLabBridge,
  type ServerCommand,
} from "@/schemas/entities/lab-bridge";
import type { PublicNetwork, PublicTraining } from "@/schemas/entities/tnn";
import { createTraining, deriveNetwork, seedNetwork, getTraining, listNetworks, listTrainings, trainingAction } from "@/services/server/tnnService";

/**
 * The lab's bridge (#415; knowledge/tnn.md, "The bridge"): pairings of a person's /lab tab with an agent. The tab
 * (signed in) makes a pairing and shows its code; an agent claims the code (no session: the code is the proof)
 * and gets a token, with which it acts as that person on the lab (as a plain user, never as an admin) and sends
 * commands to the tab. Only the person's own tabs see a pairing; the agent's token sees only its own.
 */

type Viewer = Pick<SessionClaims, "sub" | "role">;

/** lastAgentAt is written at most this often. */
const TOUCH_MS = 60_000;

const hashOf = (secret: string) => createHash("sha256").update(secret).digest("hex");

export function toPublicLabBridge(row: LabBridgeRow): PublicLabBridge {
  return PublicLabBridgeSchema.parse({
    id: row.id,
    agent: row.agentName,
    claimedAt: row.claimedAt?.toISOString() ?? null,
    codeExpiresAt: row.agentTokenHash ? null : (row.codeExpiresAt?.toISOString() ?? null),
    closed: row.closedAt !== null,
    createdAt: row.createdAt.toISOString(),
  });
}

/** A fresh code: 8 of the 32 characters, shown as two groups of four. */
export function newBridgeCode(): string {
  const chars = Array.from({ length: 8 }, () => BRIDGE_CODE_ALPHABET[randomInt(BRIDGE_CODE_ALPHABET.length)]);
  return `${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
}

const codeHash = (code: string) => hashOf(`code:${BridgeCodeSchema.parse(code)}`);

/** A new pairing for the tab, its code good for 10 minutes; the person's oldest goes past MAX_BRIDGES open. */
export const createBridge = withAuditLog(
  "lab.bridge.create",
  async (viewer: Viewer): Promise<{ bridge: PublicLabBridge; code: string }> => {
    const open = await db
      .select()
      .from(labBridges)
      .where(and(eq(labBridges.userId, viewer.sub), isNull(labBridges.closedAt)))
      .orderBy(asc(labBridges.createdAt));
    const byUse = open.sort((a, b) => (a.lastAgentAt ?? a.createdAt).getTime() - (b.lastAgentAt ?? b.createdAt).getTime());
    for (const old of byUse.slice(0, Math.max(0, byUse.length - MAX_BRIDGES + 1))) await closeRow(old.id);
    const code = newBridgeCode();
    const [row] = await db
      .insert(labBridges)
      .values({ userId: viewer.sub, codeHash: codeHash(code), codeExpiresAt: new Date(Date.now() + BRIDGE_CODE_MS) })
      .returning();
    return { bridge: toPublicLabBridge(row), code };
  },
  { describe: ([viewer], result) => ({ userId: viewer.sub, bridgeId: result?.bridge.id }) },
);

/** The person's own open pairing; 404 for anyone else's, or one that ended. */
export async function getBridgeRow(viewer: Viewer, id: string): Promise<LabBridgeRow> {
  const [row] = await db
    .select()
    .from(labBridges)
    .where(and(eq(labBridges.id, id), eq(labBridges.userId, viewer.sub)))
    .limit(1);
  if (!row || row.closedAt) throw new NotFoundError("The pairing was ended: connect again");
  return row;
}

export async function getBridge(viewer: Viewer, id: string): Promise<PublicLabBridge> {
  return toPublicLabBridge(await getBridgeRow(viewer, id));
}

async function closeRow(id: string): Promise<void> {
  await db
    .update(labBridges)
    .set({ closedAt: new Date(), codeHash: null, agentTokenHash: null })
    .where(and(eq(labBridges.id, id), isNull(labBridges.closedAt)));
  bridgeHub.close(id);
}

/** Disconnect: the agent's token stops working at once. */
export const closeBridge = withAuditLog(
  "lab.bridge.close",
  async (viewer: Viewer, id: string): Promise<void> => {
    await getBridgeRow(viewer, id);
    await closeRow(id);
  },
  { describe: ([viewer, id]) => ({ userId: viewer.sub, bridgeId: id }) },
);

/** An agent claims a code: one use, before it expires. Answers its token (shown once). */
export const claimBridge = withAuditLog(
  "lab.bridge.claim",
  async (code: string, agent: string): Promise<{ agentToken: string; bridge: PublicLabBridge }> => {
    const parsed = BridgeCodeSchema.safeParse(code);
    const name = BridgeAgentNameSchema.parse(agent);
    const wrong = new UnauthorizedError("That code is wrong, was used already, or expired: ask for a new one (Lab → Bridge → Connect)");
    if (!parsed.success) throw wrong;
    const agentToken = `${BRIDGE_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
    const now = new Date();
    const [row] = await db
      .update(labBridges)
      .set({ codeHash: null, codeExpiresAt: null, agentName: name, agentTokenHash: hashOf(agentToken), claimedAt: now, lastAgentAt: now })
      .where(
        and(
          eq(labBridges.codeHash, codeHash(parsed.data)),
          isNull(labBridges.closedAt),
          isNull(labBridges.agentTokenHash),
          gt(labBridges.codeExpiresAt, now),
        ),
      )
      .returning();
    if (!row) throw wrong;
    bridgeHub.wake(row.id);
    return { agentToken, bridge: toPublicLabBridge(row) };
  },
  { describe: (_args, result) => ({ bridgeId: result?.bridge.id }) },
);

/** The pairing an agent's token stands for, and the person it acts as (a plain user); 401 otherwise. */
export async function requireBridgeAgent(token: string | null): Promise<{ bridge: LabBridgeRow; viewer: Viewer }> {
  const secret = BridgeTokenSchema.safeParse(token);
  if (!secret.success) throw new UnauthorizedError("A bridge token is required (claim a code: POST /api/lab/agent/claim)");
  const [found] = await db
    .select({ bridge: labBridges })
    .from(labBridges)
    // #430: a pairing stops with its person's access
    .innerJoin(users, and(eq(users.id, labBridges.userId), eq(users.status, "approved")))
    .where(and(eq(labBridges.agentTokenHash, hashOf(secret.data)), isNull(labBridges.closedAt), isNotNull(labBridges.agentTokenHash)))
    .limit(1);
  const row = found?.bridge;
  if (!row) throw new UnauthorizedError("This pairing was ended (or never existed): ask the person for a new code");
  const now = new Date();
  await db
    .update(labBridges)
    .set({ lastAgentAt: now })
    .where(and(eq(labBridges.id, row.id), or(isNull(labBridges.lastAgentAt), lt(labBridges.lastAgentAt, new Date(now.getTime() - TOUCH_MS)))));
  return { bridge: row, viewer: { sub: row.userId, role: "user" } };
}

// --- the agent's commands ----------------------------------------------------------------------------

/** A training without its chart (the list stays short; `training` gives one whole). */
function trainingSummary(training: PublicTraining) {
  const { history, ...rest } = training;
  return { ...rest, generationsPlayed: history.length, lastLine: history.at(-1) ?? null };
}

function networkSummary(network: PublicNetwork) {
  const { weights, ...rest } = network;
  return { ...rest, weightCount: weights.length };
}

/** The command's line in the tab's log (what the agent did there, as the person reads it). */
function noticeOf(command: ServerCommand, result: { name?: string } = {}): string {
  switch (command.type) {
    case "trainings":
      return "Looked at the trainings";
    case "training":
      return `Looked at the training “${result.name ?? command.id}”`;
    case "networks":
      return "Looked at the kept networks";
    case "train":
      return `Queued the training “${command.name}” for this browser (${command.config.generations ?? 30} generations, ${command.config.hidden ?? 6} hidden, against ${command.config.difficulty ?? "easy"})`;
    case "stop":
      return `Stopped the training “${result.name ?? command.id}”`;
    case "resume":
      return `Resumed the training “${result.name ?? command.id}”${command.generations ? ` for ${command.generations} more generations` : ""}`;
    case "keep":
      return `Kept the network “${command.name}” from “${result.name ?? command.id}”`;
    case "seed":
      return `Kept “${command.name}”: a new version ${command.version} network playing its output biases`;
    case "derive":
      return `Kept “${command.name}”: a network copied with its outputs nudged (${Object.entries(command.tweak)
        .map(([id, delta]) => `${id}${delta > 0 ? "+" : ""}${delta}`)
        .join(", ")})`;
  }
}

async function serverCommand(viewer: Viewer, command: ServerCommand): Promise<{ data: unknown; notice: string }> {
  switch (command.type) {
    case "trainings": {
      const trainings = await listTrainings(viewer);
      return { data: { trainings: trainings.map(trainingSummary) }, notice: noticeOf(command) };
    }
    case "training": {
      const training = await getTraining(viewer, command.id);
      return { data: { training }, notice: noticeOf(command, training) };
    }
    case "networks": {
      const networks = await listNetworks(viewer);
      return { data: { networks: networks.map(networkSummary) }, notice: noticeOf(command) };
    }
    case "train": {
      const training = await createTraining(viewer, { name: command.name, config: command.config, fromNetworkId: command.fromNetworkId, runner: "browser" });
      return { data: { training: trainingSummary(training) }, notice: noticeOf(command) };
    }
    case "derive": {
      const network = await deriveNetwork(viewer, { networkId: command.networkId, name: command.name, tweak: command.tweak });
      return { data: { network: networkSummary(network) }, notice: noticeOf(command) };
    }
    case "seed": {
      const network = await seedNetwork(viewer, { name: command.name, version: command.version, hidden: command.hidden, biases: command.biases, seed: command.seed, links: command.links });
      return { data: { network: networkSummary(network) }, notice: noticeOf(command) };
    }
    case "stop":
    case "resume":
    case "keep": {
      const action =
        command.type === "stop"
          ? ({ action: "stop" } as const)
          : command.type === "resume"
            ? ({ action: "resume", generations: command.generations, runner: "browser" } as const)
            : ({ action: "keep", name: command.name } as const);
      const result = await trainingAction(viewer, command.id, action);
      return {
        data: { training: trainingSummary(result.training), network: result.network ? networkSummary(result.network) : null },
        notice: noticeOf(command, result.training),
      };
    }
  }
}

/** An agent's command: the server's own (the tab hears of it), or the tab's (its answer). */
export const runBridgeCommand = withAuditLog(
  "lab.bridge.command",
  async (agent: { bridge: LabBridgeRow; viewer: Viewer }, input: BridgeCommandInput): Promise<unknown> => {
    const command = BridgeCommandSchema.parse(input);
    if (isPageCommand(command)) return bridgeHub.ask(agent.bridge.id, command);
    const { data, notice } = await serverCommand(agent.viewer, command);
    bridgeHub.notify(agent.bridge.id, command, notice);
    return data;
  },
  { describe: ([agent, input]) => ({ userId: agent.viewer.sub, bridgeId: agent.bridge.id, command: input.type }) },
);
