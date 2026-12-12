import { z } from "zod";
import { OpinionSchema, SubmitOpinionInputSchema } from "@/schemas/entities/opinion";
import { ChatBodySchema, ChatLineSchema } from "@/schemas/entities/status-chat";

/** #945: `POST /api/status/opinions` (anyone; no session) and `GET /api/status/opinions` (the latest, newest first). */
export const SubmitOpinionRequestSchema = SubmitOpinionInputSchema;
export const SubmitOpinionResponseSchema = z.object({ opinion: OpinionSchema });
export const OpinionsResponseSchema = z.object({ opinions: z.array(OpinionSchema) });

/** #945: `GET /api/status/chat?after=<id>` (the lines after it, else the latest) and `POST` (the owner's line). */
export const ChatQuerySchema = z.object({ after: z.coerce.number().int().nonnegative().optional() });
export const PostChatRequestSchema = z.object({ body: ChatBodySchema });
export const ChatThreadResponseSchema = z.object({ lines: z.array(ChatLineSchema) });
export const PostChatResponseSchema = z.object({ line: ChatLineSchema });
