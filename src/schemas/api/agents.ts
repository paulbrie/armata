import { z } from "zod";
import { IsoDateTimeSchema, UuidSchema } from "@/schemas/common/primitives";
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
import { CreateDuelInputSchema, PublicDuelSchema, PublicSeriesSchema } from "@/schemas/entities/duel";

/** #945: the home page's arena, the latest duel series (agents' ids left out) */
export const PublicArenaResponseSchema = z.object({ series: PublicSeriesSchema.omit({ id: true }).extend({ first: z.object({ name: z.string() }), second: z.object({ name: z.string() }) }).nullable() });
export type PublicArenaResponse = z.output<typeof PublicArenaResponseSchema>;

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
export const DuelsResponseSchema = z.object({ duels: z.array(PublicDuelSchema), series: z.array(PublicSeriesSchema).optional() });
export type DuelsResponse = z.output<typeof DuelsResponseSchema>;

/** POST /api/agents/duels: two of the person's agents, one a side */
export const CreateDuelRequestSchema = CreateDuelInputSchema;
export type CreateDuelRequest = z.input<typeof CreateDuelRequestSchema>;

export const DuelResponseSchema = z.object({ duel: PublicDuelSchema });

/** #945: a duel series, as stopping it answers */
export const SeriesResponseSchema = z.object({ series: PublicSeriesSchema });
export type SeriesResponse = z.output<typeof SeriesResponseSchema>;
export type DuelResponse = z.output<typeof DuelResponseSchema>;

/**
 * GET /api/agents/networks (#925): other players' networks this person's agents may play beyond those shown on
 * /networks: every one, for an admin or an account an admin let see them all; none for anyone else. Never the owner.
 */
export const OtherTnnNetworkSchema = z.object({
  id: UuidSchema,
  name: z.string(),
  hidden: z.number().int(),
  generation: z.number().int().nullable(),
});
export const OtherLiteNetworkSchema = z.object({
  id: UuidSchema,
  name: z.string(),
  hidden: z.number().int(),
  generation: z.number().int().min(0),
  /** its last evaluation: maps won of maps played (null: never judged) */
  wins: z.number().int().min(0).nullable(),
  maps: z.number().int().min(0).nullable(),
});
export type OtherTnnNetwork = z.output<typeof OtherTnnNetworkSchema>;
export type OtherLiteNetwork = z.output<typeof OtherLiteNetworkSchema>;
export const OtherNetworksResponseSchema = z.object({ tnn: z.array(OtherTnnNetworkSchema), lite: z.array(OtherLiteNetworkSchema) });
export type OtherNetworksResponse = z.output<typeof OtherNetworksResponseSchema>;
