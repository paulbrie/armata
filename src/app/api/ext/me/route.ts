import { jsonResponse, withRoute } from "@/lib/api/route";
import { ExtMeResponseSchema } from "@/schemas/api/extension";
import { requireApiToken } from "@/services/server/apiTokensService";

// /api/ext/*: the browser extension's routes, authenticated by an extension token (not the session cookie)

export const GET = withRoute(async (request) => {
  const viewer = await requireApiToken(request);
  return jsonResponse(ExtMeResponseSchema, { user: { email: viewer.email, role: viewer.role } }, { headers: { "cache-control": "no-store" } });
});
