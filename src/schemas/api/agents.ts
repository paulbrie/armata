import { z } from "zod";
import { IsoDateTimeSchema } from "@/schemas/common/primitives";
import {
  AgentLogLineSchema,
  CommanderPayloadSchema,
  CreateAgentInputSchema,
  DecisionEntrySchema,
  DoctrineSchema,
  LiveStateSchema,
  PublicAgentSchema,
  PublicBattleSchema,
  UpdateAgentInputSchema,
} from "@/schemas/entities/agent";
import { CreateDuelInputSchema, PublicDuelSchema } from "@/schemas/entities/duel";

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
  /** its latest battle as it stands (every 2 s while it runs; the last at its end), and when it was written */
  live: LiveStateSchema.nullable().optional(),
  liveAt: IsoDateTimeSchema.nullable().optional(),
});
export type AgentFeedResponse = z.output<typeof AgentFeedResponseSchema>;

/** #448, GET /api/agents/:id/logs?after=<line id>: the agent as it is now, and its log lines after that one (oldest first) */
export const AgentLogsQuerySchema = z.object({ after: z.coerce.number().int().nonnegative().optional() });
export type AgentLogsQuery = z.output<typeof AgentLogsQuerySchema>;

export const AgentLogsResponseSchema = z.object({
  agent: PublicAgentSchema,
  lines: z.array(AgentLogLineSchema),
});
export type AgentLogsResponse = z.output<typeof AgentLogsResponseSchema>;

/** #454, GET /api/agents/:id/decisions/:decisionId/payload: what the commander was sent for that decision */
export const DecisionPayloadResponseSchema = z.object({ payload: CommanderPayloadSchema.nullable() });
export type DecisionPayloadResponse = z.output<typeof DecisionPayloadResponseSchema>;

/** #442, GET /api/agents/:id/doctrine: the agent's own doctrine, null when it fights by the built-in one */
export const AgentDoctrineResponseSchema = z.object({ doctrine: z.string().nullable() });
export type AgentDoctrineResponse = z.output<typeof AgentDoctrineResponseSchema>;

/** PUT /api/agents/:id/doctrine: its own doctrine; null, "" or the built-in text itself: back to the built-in one */
export const SetAgentDoctrineRequestSchema = z.object({ doctrine: DoctrineSchema.nullable() });
export type SetAgentDoctrineRequest = z.input<typeof SetAgentDoctrineRequestSchema>;

/** GET /api/agents/duels: the person's agent duels, newest first */
export const DuelsResponseSchema = z.object({ duels: z.array(PublicDuelSchema) });
export type DuelsResponse = z.output<typeof DuelsResponseSchema>;

/** POST /api/agents/duels: two of the person's agents, one a side */
export const CreateDuelRequestSchema = CreateDuelInputSchema;
export type CreateDuelRequest = z.input<typeof CreateDuelRequestSchema>;

export const DuelResponseSchema = z.object({ duel: PublicDuelSchema });
export type DuelResponse = z.output<typeof DuelResponseSchema>;
