import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { ApiTokensResponseSchema, CreateApiTokenRequestSchema, CreateApiTokenResponseSchema } from "@/schemas/api/tokens";
import { createApiToken, listApiTokens } from "@/services/server/apiTokensService";

export const GET = withRoute(async () => {
  const session = await requireSession();
  const tokens = await listApiTokens(session);
  return jsonResponse(ApiTokensResponseSchema, { tokens }, { headers: { "cache-control": "no-store" } });
});

export const POST = withRoute(async (request) => {
  const session = await requireSession();
  const input = await parseJsonBody(request, CreateApiTokenRequestSchema);
  const created = await createApiToken(session, input);
  return jsonResponse(CreateApiTokenResponseSchema, created, { status: 201, headers: { "cache-control": "no-store" } });
});
