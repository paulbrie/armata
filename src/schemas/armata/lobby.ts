import { z } from "zod";

/**
 * The lobby's and the battle stream's JSON records (developer docs, "Taking a seat", "The stream").
 * Loose objects: the agent reads only what it needs, and a newer server may add fields.
 */

/** A `state` record on the AI's seat stream (`GET <lobby>/seat`): the room that seats it, or null. */
export const SeatStateSchema = z.object({ room: z.string().min(1).nullable() });

export const RegisteredAiSchema = z.object({
  id: z.string().min(1),
  credential: z.string().min(1),
});
export const SeatingsSchema = z.object({
  seatings: z.array(z.object({ room: z.string().min(1), seat: z.string().min(1), credential: z.string().min(1) })).max(1),
});

/** The battle's way in, handed out in the room's `phase` once the battle server is up. */
export const TicketSchema = z.looseObject({
  address: z.url(),
  battle: z.string().min(1),
  side: z.string().optional(),
  player: z.string().min(1),
});
export type Ticket = z.output<typeof TicketSchema>;

/** A `state` record on a room's stream: the room as its reader sees it. */
export const RoomViewSchema = z.looseObject({
  code: z.string().optional(),
  you: z.string().nullable().optional(),
  canStart: z.boolean().optional(),
  phase: z.looseObject({ kind: z.string(), ticket: TicketSchema.optional() }),
});
export type RoomView = z.output<typeof RoomViewSchema>;

/** A stream's `open` record. A battle stream's carries the tick rate and the decoder's layout. */
export const StreamOpenSchema = z.looseObject({
  resume: z.string(),
  tickHz: z.coerce.number().optional(),
  layout: z.string().optional(),
});
export type StreamOpen = z.output<typeof StreamOpenSchema>;

/** A battle stream's `status` record: running, finished or failed. */
export const BattleStatusSchema = z.looseObject({ status: z.string(), slow: z.boolean().optional() });

/** Every stream's last record. */
export const StreamEndSchema = z.looseObject({ reason: z.string().optional() });

/** A lobby refusal or a room action's answer. */
export const ActReplySchema = z.looseObject({ ok: z.literal(true).optional(), refused: z.string().optional() });
