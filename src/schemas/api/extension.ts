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
