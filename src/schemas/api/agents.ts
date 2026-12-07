import { z } from "zod";
import {
  CreateAgentInputSchema,
  DecisionEntrySchema,
  DoctrineSchema,
  PublicAgentSchema,
  PublicBattleSchema,
  UpdateAgentInputSchema,
} from "@/schemas/entities/agent";

/** GET /api/agents */
export const AgentsResponseSchema = z.object({ agents: z.array(PublicAgentSchema) });
export type AgentsResponse = z.output<typeof AgentsResponseSchema>;

/** POST /api/agents (the agents form uses it with zodResolver too) */
export const CreateAgentRequestSchema = CreateAgentInputSchema;
export type CreateAgentRequest = z.input<typeof CreateAgentRequestSchema>;

/** PATCH /api/agents/:id */
export const UpdateAgentRequestSchema = UpdateAgentInputSchema;
export type UpdateAgentRequest = z.input<typeof UpdateAgentRequestSchema>;

/** POST, PATCH /api/agents(/:id) */
export const AgentResponseSchema = z.object({ agent: PublicAgentSchema });
export type AgentResponse = z.output<typeof AgentResponseSchema>;

/** GET /api/agents/:id/feed?after=<decision id> */
export const AgentFeedQuerySchema = z.object({ after: z.coerce.number().int().nonnegative().optional() });
export type AgentFeedQuery = z.output<typeof AgentFeedQuerySchema>;

export const AgentFeedResponseSchema = z.object({
  agent: PublicAgentSchema,
  battle: PublicBattleSchema.nullable(),
  decisions: z.array(DecisionEntrySchema),
});
export type AgentFeedResponse = z.output<typeof AgentFeedResponseSchema>;

/** #442, GET /api/agents/:id/doctrine: the agent's own doctrine, null when it fights by the built-in one */
export const AgentDoctrineResponseSchema = z.object({ doctrine: z.string().nullable() });
export type AgentDoctrineResponse = z.output<typeof AgentDoctrineResponseSchema>;

/** PUT /api/agents/:id/doctrine: its own doctrine; null, "" or the built-in text itself: back to the built-in one */
export const SetAgentDoctrineRequestSchema = z.object({ doctrine: DoctrineSchema.nullable() });
export type SetAgentDoctrineRequest = z.input<typeof SetAgentDoctrineRequestSchema>;
