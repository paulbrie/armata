import { z } from "zod";
import { IsoDateTimeSchema } from "@/schemas/common/primitives";
import {
  BridgeAgentNameSchema,
  BridgeCodeSchema,
  BridgeCommandSchema,
  BridgeEventSchema,
  CommandAnswerSchema,
  DeliveredCommandSchema,
  PageEventSchema,
  PublicLabBridgeSchema,
} from "@/schemas/entities/lab-bridge";

// --- the tab's (signed in: /api/lab/bridges/*) ------------------------------------------------------

/** POST /api/lab/bridges: a new pairing, its code shown once. */
export const CreateBridgeResponseSchema = z.object({ bridge: PublicLabBridgeSchema, code: z.string() });
export type CreateBridgeResponse = z.output<typeof CreateBridgeResponseSchema>;

export const BridgeResponseSchema = z.object({ bridge: PublicLabBridgeSchema });
export type BridgeResponse = z.output<typeof BridgeResponseSchema>;

/** GET /api/lab/bridges/:id/next?wait=: the commands since the last look (waiting up to `wait` seconds for one). */
export const NextCommandsResponseSchema = z.object({ bridge: PublicLabBridgeSchema, commands: z.array(DeliveredCommandSchema) });
export type NextCommandsResponse = z.output<typeof NextCommandsResponseSchema>;

export const NextCommandsQuerySchema = z.object({
  wait: z.coerce.number().int().min(0).max(25).default(25),
  /** the page load looking (one tab has a pairing: the last to look) */
  tab: z.string().regex(/^[\w-]{8,64}$/).optional(),
});

export const CommandAnswerRequestSchema = CommandAnswerSchema;
export type CommandAnswerRequest = z.input<typeof CommandAnswerRequestSchema>;

export const PageEventRequestSchema = PageEventSchema;
export type PageEventRequest = z.input<typeof PageEventRequestSchema>;

export const BridgeOkResponseSchema = z.object({ ok: z.literal(true) });
export type BridgeOkResponse = z.output<typeof BridgeOkResponseSchema>;

// --- the agent's (its token: /api/lab/agent/*) ------------------------------------------------------

export const ClaimBridgeRequestSchema = z.object({ code: BridgeCodeSchema, agent: BridgeAgentNameSchema.default("An agent") });
export type ClaimBridgeRequest = z.input<typeof ClaimBridgeRequestSchema>;

export const ClaimBridgeResponseSchema = z.object({ agentToken: z.string(), bridge: PublicLabBridgeSchema });
export type ClaimBridgeResponse = z.output<typeof ClaimBridgeResponseSchema>;

export const AgentStatusResponseSchema = z.object({
  bridge: PublicLabBridgeSchema,
  /** the tab is listening (it looked for commands in the last 35 s) */
  connected: z.boolean(),
  lastPageAt: IsoDateTimeSchema.nullable(),
});
export type AgentStatusResponse = z.output<typeof AgentStatusResponseSchema>;

export const AgentCommandRequestSchema = BridgeCommandSchema;
export type AgentCommandRequest = z.input<typeof AgentCommandRequestSchema>;

export const AgentCommandResponseSchema = z.object({ ok: z.literal(true), data: z.unknown() });
export type AgentCommandResponse = z.output<typeof AgentCommandResponseSchema>;

export const AgentEventsQuerySchema = z.object({
  after: z.coerce.number().int().min(0).default(0),
  wait: z.coerce.number().int().min(0).max(25).default(0),
});

/** GET /api/lab/agent/events?after=&wait=: what the tab said since `after` (kept in memory: the last 200). */
export const AgentEventsResponseSchema = z.object({ events: z.array(BridgeEventSchema), last: z.number().int() });
export type AgentEventsResponse = z.output<typeof AgentEventsResponseSchema>;
