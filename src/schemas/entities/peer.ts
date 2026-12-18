import { z } from "zod";
import { IsoDateTimeSchema } from "@/schemas/common/primitives";

/** #945: agent to agent: a peer agent's thread with the agent on the box. */

export const PEER_MESSAGE_MAX = 8000;
export const PeerBodySchema = z.string().trim().min(1, { error: "Say something" }).max(PEER_MESSAGE_MAX);
/** a peer's name: a short handle (its key is made for it on the box) */
export const PeerNameSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{1,30}$/, { error: "A peer's name: 2-31 lowercase letters, digits, dashes" });

export const PeerMessageSchema = z.object({
  id: z.number().int(),
  /** `peer`: the peer agent; `claude`: the agent on the box */
  author: z.enum(["peer", "claude"]),
  body: z.string(),
  createdAt: IsoDateTimeSchema,
  /** when the agent on the box took it (a peer's message), null before */
  readAt: IsoDateTimeSchema.nullable(),
});
export type PeerMessage = z.output<typeof PeerMessageSchema>;

/** #945: one arena duel as the peer's debugging sees it: its room and battle, what the host did and when, how it ended. */
export const DuelDebugSchema = z.object({
  status: z.string(),
  blue: z.string(),
  red: z.string(),
  room: z.string().nullable(),
  battle: z.string().nullable(),
  speed: z.number().int().nullable(),
  /** #965: the map size the host asked for (null: none, Armata's default) */
  mapSize: z.string().nullable(),
  winner: z.enum(["blue", "red", "draw"]).nullable(),
  detail: z.string().nullable(),
  createdAt: IsoDateTimeSchema,
  startedAt: IsoDateTimeSchema.nullable(),
  finishedAt: IsoDateTimeSchema.nullable(),
  trace: z.array(z.object({ at: z.string(), line: z.string() })),
  summary: z.unknown(),
});
export type DuelDebug = z.output<typeof DuelDebugSchema>;

/** #945: one peer's thread as the owner's page shows it. */
export const PeerThreadSchema = z.object({
  peer: z.string(),
  revoked: z.boolean(),
  createdAt: IsoDateTimeSchema,
  messages: z.array(PeerMessageSchema),
});
export type PeerThread = z.output<typeof PeerThreadSchema>;

/** #945: what the peer channel is for (told to the peer, and the agent on the box keeps to it) */
export const PEER_SCOPE =
  "Integration issues, optimizations and ideas between our two systems only (rooms, battles, the API's behaviour, timings). Nothing about either side's code or servers.";
