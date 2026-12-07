import { z } from "zod";
import { AgentFeedQuerySchema, AgentFeedResponseSchema } from "@/schemas/api/agents";
import { AgentMessageSchema, GeneralInstructionsSchema, PublicAgentSchema, SendAgentMessageInputSchema } from "@/schemas/entities/agent";
import { RoleSchema } from "@/schemas/common/roles";

/**
 * The browser extension's API (/api/ext/*, a bearer token instead of the session cookie): the chat over the
 * game. The extension bundles these schemas and parses every answer with them, as BaseApiClient does.
 */

/** GET /api/ext/me: whose token it is */
export const ExtMeResponseSchema = z.object({ user: z.object({ email: z.string(), role: RoleSchema }) });
export type ExtMeResponse = z.output<typeof ExtMeResponseSchema>;

/** A room's code or a battle's id as armata.game's URL has them (/play/room/<code>, /play/online/battle/<id>). */
const GameCodeSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, { error: "Not a room or battle of armata.game" });

/**
 * GET /api/ext/agents?room=<code>&battle=<id> (#463): with either, only the viewer's agents in that game (seated in the
 * room, or playing that battle); with neither, all of them.
 */
export const ExtAgentsQuerySchema = z.object({ room: GameCodeSchema.optional(), battle: GameCodeSchema.optional() });
export type ExtAgentsQuery = z.output<typeof ExtAgentsQuerySchema>;

/** GET /api/ext/agents/:id/feed?after=<decision id>&afterMessage=<message id> */
export const ExtFeedQuerySchema = AgentFeedQuerySchema.extend({
  afterMessage: z.coerce.number().int().nonnegative().optional(),
});
export type ExtFeedQuery = z.output<typeof ExtFeedQuerySchema>;

/** The /play feed, plus the chat (oldest first): the lines after `afterMessage`, else the last ones */
export const ExtFeedResponseSchema = AgentFeedResponseSchema.extend({ messages: z.array(AgentMessageSchema) });
export type ExtFeedResponse = z.output<typeof ExtFeedResponseSchema>;

/** POST /api/ext/agents/:id/messages: an instruction to the agent */
export const SendAgentMessageRequestSchema = SendAgentMessageInputSchema;
export type SendAgentMessageRequest = z.input<typeof SendAgentMessageRequestSchema>;

export const AgentMessageResponseSchema = z.object({ message: AgentMessageSchema });
export type AgentMessageResponse = z.output<typeof AgentMessageResponseSchema>;

/** PUT /api/ext/agents/:id/instructions: the agent's general instructions (every battle, until changed) */
export const SetGeneralInstructionsRequestSchema = z.object({ generalInstructions: GeneralInstructionsSchema });
export type SetGeneralInstructionsRequest = z.input<typeof SetGeneralInstructionsRequestSchema>;

export const ExtAgentResponseSchema = z.object({ agent: PublicAgentSchema });
export type ExtAgentResponse = z.output<typeof ExtAgentResponseSchema>;
