import type { NextRequest } from "next/server";
import { jsonResponse, parseJsonBody, parseSearchParams, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { ChatQuerySchema, ChatThreadResponseSchema, PostChatRequestSchema, PostChatResponseSchema } from "@/schemas/api/status";
import { chatThread, postOwnerLine } from "@/services/server/statusChatService";

/** #945: the owner's chat with the agent running the training experiments (super admins): the lines after `after`. */
export const GET = withRoute(async (request: NextRequest) => {
  const session = await requireSession();
  const { after } = parseSearchParams(request, ChatQuerySchema);
  return jsonResponse(ChatThreadResponseSchema, { lines: await chatThread(session, after) }, { headers: { "cache-control": "no-store" } });
});

/** #945: the owner's line; the agent on the box takes it (`npm run status:chat -- watch`). */
export const POST = withRoute(async (request: NextRequest) => {
  const session = await requireSession();
  const { body } = await parseJsonBody(request, PostChatRequestSchema);
  return jsonResponse(PostChatResponseSchema, { line: await postOwnerLine(session, body) }, { status: 201 });
});
