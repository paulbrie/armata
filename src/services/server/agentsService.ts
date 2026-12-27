import "server-only";
import { and, asc, eq, inArray, isNotNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { agents, battles, liteNetworks, tnnNetworks, users, type AgentRow } from "@/lib/db/schema";
import { TINY_SAVE_VERSION } from "@/schemas/entities/lite";
import { isUniqueViolation } from "@/lib/db/errors";
import { withAuditLog } from "@/lib/audit";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import type { SessionClaims } from "@/schemas/common/auth";
import { savedDoctrine } from "@/lib/armata/commanders/doctrine";
import { seesAllNetworks } from "@/services/server/usersService";
import type { OtherNetworksResponse } from "@/schemas/api/agents";
import {
  CreateAgentInputSchema,
  PublicAgentSchema,
  UpdateAgentInputSchema,
  type AgentStatus,
  type CreateAgentInput,
  type PublicAgent,
  type UpdateAgentInput,
} from "@/schemas/entities/agent";

/**
 * Agents: the Armata AIs people connect (by the credential the game's Developer page made). Owners see and
 * change their own; admins see all. The credential never leaves the server (`credentialHint` instead).
 */

type Viewer = Pick<SessionClaims, "sub" | "role">;

export function toPublicAgent(row: AgentRow): PublicAgent {
  return PublicAgentSchema.parse({
    id: row.id,
    name: row.name,
    commander: row.commander,
    model: row.model,
    decisionIntervalS: row.decisionIntervalS,
    networkId: row.networkId,
    liteNetworkId: row.liteNetworkId,
    generalInstructions: row.generalInstructions,
    customDoctrine: row.doctrine !== null,
    enabled: row.enabled,
    status: row.status,
    statusDetail: row.statusDetail,
    room: row.room,
    credentialHint: row.credential.slice(-4),
    lastSeenAt: row.lastSeenAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}

const visibleTo = (viewer: Viewer) => (viewer.role === "admin" ? undefined : eq(agents.ownerId, viewer.sub));

export async function listAgents(viewer: Viewer): Promise<PublicAgent[]> {
  const rows = await db.select().from(agents).where(visibleTo(viewer)).orderBy(asc(agents.createdAt));
  return rows.map(toPublicAgent);
}

/** The agent, if the viewer may see it; a 404 otherwise (whether or not it exists). */
/**
 * #463: the viewer's agents in one game of armata.game, the page a tab shows (the extension reads it off the URL): seated
 * in that room now, or playing a running battle in that room or with that battle id. Codes compare without case.
 */
export async function listAgentsInGame(viewer: Viewer, place: { room?: string; battle?: string }): Promise<PublicAgent[]> {
  const room = place.room?.toLowerCase();
  const battle = place.battle?.toLowerCase();
  const inBattle = [
    room ? sql`lower(${battles.room}) = ${room}` : undefined,
    battle ? sql`lower(${battles.battle}) = ${battle}` : undefined,
  ].filter((condition): condition is SQL => condition !== undefined);
  if (!room && !inBattle.length) return [];
  const playing = db
    .select({ id: battles.agentId })
    .from(battles)
    .where(and(eq(battles.status, "running"), or(...inBattle)));
  const rows = await db
    .select()
    .from(agents)
    .where(and(visibleTo(viewer), or(room ? sql`lower(${agents.room}) = ${room}` : undefined, inBattle.length ? inArray(agents.id, playing) : undefined)))
    .orderBy(asc(agents.createdAt));
  return rows.map(toPublicAgent);
}

export async function getAgentRow(viewer: Viewer, id: string): Promise<AgentRow> {
  const [row] = await db
    .select()
    .from(agents)
    .where(and(eq(agents.id, id), visibleTo(viewer)))
    .limit(1);
  if (!row) throw new NotFoundError("Agent not found");
  return row;
}

/**
 * A "tnn" commander plays a network the agent's owner may use (their own, or one its owner shows on /networks, #910; an
 * admin's agent any), a "lite" one a save from /training likewise, of a version that plays Armata (#767): checked
 * whenever the commander or the network changes. One taken off /networks later stays with the agents that picked it
 * (anyone could have downloaded it meanwhile); deleted, they have none.
 * #928: a network given under any commander is checked as well (a Claude agent's too): the one an agent holds is
 * exempt (#917), so it must have been one it may use when it was given.
 */
async function checkNetwork(
  viewer: Viewer,
  commander: string,
  networkId: string | null | undefined,
  liteNetworkId?: string | null,
  held: { networkId: string | null; liteNetworkId: string | null } = { networkId: null, liteNetworkId: null },
): Promise<void> {
  // #928: a tiny net given beside a Training save (or under Claude) is checked as one picked
  if (commander !== "tnn" && networkId && networkId !== held.networkId) await checkTnnNetwork(viewer, networkId, false);
  if (commander === "lite") return checkLiteNetwork(viewer, liteNetworkId, liteNetworkId === held.liteNetworkId || (await mayPickAny(viewer)));
  // and a Training save given beside a tiny net (or under Claude): whose it is (it plays Armata or not, checked once picked)
  if (liteNetworkId && liteNetworkId !== held.liteNetworkId) await checkLiteNetwork(viewer, liteNetworkId, await mayPickAny(viewer), false);
  if (commander !== "tnn") return;
  if (!networkId) throw new ValidationError("Pick the network this AI plays", [{ path: "networkId", message: "Pick a network" }]);
  await checkTnnNetwork(viewer, networkId, networkId === held.networkId);
}

/** `held`: the agent's own already (#917: taken off /networks since or not, it only has to exist). */
async function checkTnnNetwork(viewer: Viewer, networkId: string, held: boolean): Promise<void> {
  // #925: any network, for whom may pick any
  const mayUse = held || (await mayPickAny(viewer)) ? undefined : or(eq(tnnNetworks.ownerId, viewer.sub), isNotNull(tnnNetworks.exposedAt));
  const [network] = await db
    .select({ id: tnnNetworks.id })
    .from(tnnNetworks)
    .where(and(eq(tnnNetworks.id, networkId), mayUse))
    .limit(1);
  if (!network) throw new ValidationError("That network isn't yours nor shared", [{ path: "networkId", message: "Not one of yours nor shared on /networks" }]);
}

/**
 * `any`: it may play this one whoever owns it, shown or not (the agent's own already, or #925: whom may pick any);
 * `plays`: it must play Armata (it is the commander's; not when only given beside another commander, #928).
 */
async function checkLiteNetwork(viewer: Viewer, liteNetworkId: string | null | undefined, any = false, plays = true): Promise<void> {
  if (!liteNetworkId) throw new ValidationError("Pick the network this AI plays", [{ path: "liteNetworkId", message: "Pick a network" }]);
  const mayUse = any ? undefined : or(eq(liteNetworks.ownerId, viewer.sub), isNotNull(liteNetworks.exposedAt));
  const [save] = await db
    .select({ version: sql<number>`(${liteNetworks.save}->>'version')::int` })
    .from(liteNetworks)
    .where(and(eq(liteNetworks.id, liteNetworkId), mayUse))
    .limit(1);
  if (!save) throw new ValidationError("That network isn't yours nor shared", [{ path: "liteNetworkId", message: "Not one of yours nor shared on /networks" }]);
  if (plays && save.version <= TINY_SAVE_VERSION) {
    throw new ValidationError("That save is of lite's own simulator: it can't play Armata", [{ path: "liteNetworkId", message: "Not a network that plays Armata" }]);
  }
}

/** #925: an admin, or an account an admin let see every network: its agents may play any user's network. */
async function mayPickAny(viewer: Viewer): Promise<boolean> {
  return viewer.role === "admin" || (await seesAllNetworks(viewer.sub));
}

/** At most this many of each kind in the picker's "Other players'" (the latest first). */
export const OTHER_NETWORKS_MAX = 200;

/**
 * #925: the networks of other players this person's agents may play beyond those shown on /networks: every one, for
 * an admin or an account an admin let see them all (a tiny net, or a Training save that plays Armata); none for
 * anyone else. Names and numbers only: never who owns them.
 */
export async function listOtherNetworks(viewer: Viewer): Promise<OtherNetworksResponse> {
  if (!(await mayPickAny(viewer))) return { tnn: [], lite: [] };
  const last = sql`${liteNetworks.save}->'history'->-1`;
  const [tnn, lite] = await Promise.all([
    db
      .select({ id: tnnNetworks.id, name: tnnNetworks.name, hidden: tnnNetworks.hidden, generation: tnnNetworks.generation })
      .from(tnnNetworks)
      .where(sql`${tnnNetworks.ownerId} <> ${viewer.sub}`)
      .orderBy(sql`${tnnNetworks.createdAt} desc`)
      .limit(OTHER_NETWORKS_MAX),
    db
      .select({
        id: liteNetworks.id,
        name: liteNetworks.name,
        hidden: liteNetworks.hidden,
        generation: liteNetworks.generation,
        wins: sql<number | null>`(${last}->>'wins')::int`,
        maps: sql<number | null>`(${last}->>'maps')::int`,
      })
      .from(liteNetworks)
      .where(and(sql`${liteNetworks.ownerId} <> ${viewer.sub}`, sql`(${liteNetworks.save}->>'version')::int > ${TINY_SAVE_VERSION}`))
      .orderBy(sql`${liteNetworks.createdAt} desc`)
      .limit(OTHER_NETWORKS_MAX),
  ]);
  return { tnn, lite };
}

export const createAgent = withAuditLog(
  "agent.create",
  async (viewer: Viewer, input: CreateAgentInput): Promise<PublicAgent> => {
    const { name, credential, commander, model, decisionIntervalS, networkId, liteNetworkId } = CreateAgentInputSchema.parse(input);
    await checkNetwork(viewer, commander, networkId, liteNetworkId);
    try {
      const [row] = await db
        .insert(agents)
        .values({ ownerId: viewer.sub, name, credential, commander, model: model || null, decisionIntervalS, networkId: networkId ?? null, liteNetworkId: liteNetworkId ?? null })
        .returning();
      return toPublicAgent(row);
    } catch (error) {
      if (isUniqueViolation(error, "agents_credential_unique")) throw new ConflictError("This AI is already connected");
      throw error;
    }
  },
  { describe: ([viewer, input], agent) => ({ userId: viewer.sub, commander: input.commander ?? "claude", agentId: agent?.id }) },
);

export const updateAgent = withAuditLog(
  "agent.update",
  async (viewer: Viewer, id: string, input: UpdateAgentInput): Promise<PublicAgent> => {
    const patch = UpdateAgentInputSchema.parse(input);
    const current = await getAgentRow(viewer, id);
    if (patch.commander !== undefined || patch.networkId !== undefined || patch.liteNetworkId !== undefined) {
      await checkNetwork(
        viewer,
        patch.commander ?? current.commander,
        patch.networkId === undefined ? current.networkId : patch.networkId,
        patch.liteNetworkId === undefined ? current.liteNetworkId : patch.liteNetworkId,
        { networkId: current.networkId, liteNetworkId: current.liteNetworkId },
      );
    }
    // general instructions alone don't restart the agent (the worker restarts one whose updatedAt moved): a
    // battle under way reads them within seconds instead
    const onlyInstructions = Object.keys(patch).every((key) => key === "generalInstructions");
    const [row] = await db
      .update(agents)
      .set({
        ...patch,
        ...(patch.model !== undefined ? { model: patch.model || null } : {}),
        ...(onlyInstructions ? { updatedAt: sql`${agents.updatedAt}` } : {}),
      })
      .where(eq(agents.id, id))
      .returning();
    return toPublicAgent(row);
  },
  { describe: ([viewer, id, input]) => ({ userId: viewer.sub, agentId: id, fields: Object.keys(input) }) },
);

export const deleteAgent = withAuditLog(
  "agent.delete",
  async (viewer: Viewer, id: string): Promise<void> => {
    await getAgentRow(viewer, id);
    await db.delete(agents).where(eq(agents.id, id));
  },
  { describe: ([viewer, id]) => ({ userId: viewer.sub, agentId: id }) },
);

/** #442: the agent's own doctrine (null: it fights by the built-in one), if the viewer may see the agent. */
export async function getAgentDoctrine(viewer: Viewer, id: string): Promise<string | null> {
  return (await getAgentRow(viewer, id)).doctrine;
}

/**
 * #442: saves the agent's own doctrine; null, "" or the built-in text itself go back to the built-in one. Like the
 * general instructions it doesn't restart a battle under way: the commander reads it before each decision.
 */
export const setAgentDoctrine = withAuditLog(
  "agent.doctrine",
  async (viewer: Viewer, id: string, text: string | null): Promise<{ agent: PublicAgent; doctrine: string | null }> => {
    await getAgentRow(viewer, id);
    const doctrine = savedDoctrine(text);
    const [row] = await db
      .update(agents)
      .set({ doctrine, updatedAt: sql`${agents.updatedAt}` })
      .where(eq(agents.id, id))
      .returning();
    return { agent: toPublicAgent(row), doctrine };
  },
  { describe: ([viewer, id], result) => ({ userId: viewer.sub, agentId: id, custom: result ? result.doctrine !== null : undefined, chars: result?.doctrine?.length }) },
);

// --- for the agent worker (scripts/agent-worker.ts) ------------------------------------------------

/** #442: the agent's own doctrine as it is now (null: the built-in one, or the agent is gone). */
export async function agentDoctrine(agentId: string): Promise<string | null> {
  const [row] = await db.select({ doctrine: agents.doctrine }).from(agents).where(eq(agents.id, agentId)).limit(1);
  return row?.doctrine ?? null;
}

/** The agent's general instructions as they are now ("" when it has none, or is gone). */
export async function agentGeneralInstructions(agentId: string): Promise<string> {
  const [row] = await db.select({ text: agents.generalInstructions }).from(agents).where(eq(agents.id, agentId)).limit(1);
  return row?.text ?? "";
}

/** Every enabled agent whose owner is authorised (#430), credential included: only the worker calls this. */
export async function listRunnableAgents(ownerEmail?: string): Promise<AgentRow[]> {
  const rows = await db
    .select({ agent: agents })
    .from(agents)
    .innerJoin(users, and(eq(users.id, agents.ownerId), eq(users.status, "approved")))
    .where(and(eq(agents.enabled, true), ownerEmail ? eq(users.email, ownerEmail) : undefined))
    .orderBy(asc(agents.createdAt));
  return rows.map((row) => row.agent);
}

/** The worker's report of where an agent is; bumps lastSeenAt. Not audited: it's the worker's heartbeat. */
export async function setAgentStatus(
  id: string,
  update: { status: AgentStatus; detail: string | null; room: string | null },
): Promise<void> {
  // status writes must not bump updatedAt: the worker restarts an agent whose settings changed (updatedAt)
  await db
    .update(agents)
    .set({ status: update.status, statusDetail: update.detail, room: update.room, lastSeenAt: new Date(), updatedAt: sql`${agents.updatedAt}` })
    .where(eq(agents.id, id));
}

/** Marks the agents the worker is running as alive. */
export async function touchAgents(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db
    .update(agents)
    .set({ lastSeenAt: new Date(), updatedAt: sql`${agents.updatedAt}` })
    .where(inArray(agents.id, ids));
}

/** On worker start and stop: nothing it isn't running is online. */
export async function markAgentsOffline(exceptIds: string[] = []): Promise<void> {
  await db
    .update(agents)
    .set({ status: "offline", statusDetail: null, room: null, updatedAt: sql`${agents.updatedAt}` })
    .where(exceptIds.length ? notInArray(agents.id, exceptIds) : undefined);
}
