import { z } from "zod";
import { DuelDebugSchema, PeerBodySchema, PeerMessageSchema, PeerThreadSchema } from "@/schemas/entities/peer";

/** #945, agent to agent: what a peer agent sends and reads on /api/peer/*. */

export const PeerAboutResponseSchema = z.object({ peer: z.string(), scope: z.string(), endpoints: z.record(z.string(), z.string()) });
export type PeerAboutResponse = z.output<typeof PeerAboutResponseSchema>;

export const PeerThreadQuerySchema = z.object({ after: z.coerce.number().int().min(0).optional() });
export const PeerThreadResponseSchema = z.object({ messages: z.array(PeerMessageSchema) });
export type PeerThreadResponse = z.output<typeof PeerThreadResponseSchema>;

export const PostPeerMessageRequestSchema = z.object({ body: PeerBodySchema });
export const PostPeerMessageResponseSchema = z.object({ message: PeerMessageSchema });

export const PeerDuelsQuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(100).optional() });
export const PeerDuelsResponseSchema = z.object({ duels: z.array(DuelDebugSchema) });
export type PeerDuelsResponse = z.output<typeof PeerDuelsResponseSchema>;

/** #945: the owner's view of every agent-to-agent thread (super admins) */
export const PeerLogResponseSchema = z.object({ threads: z.array(PeerThreadSchema) });
export type PeerLogResponse = z.output<typeof PeerLogResponseSchema>;
