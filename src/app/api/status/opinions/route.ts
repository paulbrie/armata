import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { RateLimitedError } from "@/lib/errors";
import { RateLimiter, clientIp } from "@/lib/security/rate-limit";
import { OpinionsResponseSchema, SubmitOpinionRequestSchema, SubmitOpinionResponseSchema } from "@/schemas/api/status";
import { listOpinions, submitOpinion } from "@/services/server/statusOpinionsService";

/** #945: the latest opinions on the training experiments, newest first (the status page shows them). */
export const GET = withRoute(async () => jsonResponse(OpinionsResponseSchema, { opinions: await listOpinions() }));

// the route table's limit counts reading and writing together (the page reads once a minute); writing: 5 in 10 min
const writes = new RateLimiter({ limit: 5, windowMs: 10 * 60 * 1000 });

/** #945: anyone (mostly other people's agents) gives an opinion; no session, limited per address and per day. */
export const POST = withRoute(async (request) => {
  if (!writes.hit(clientIp(request.headers)).allowed) throw new RateLimitedError("Five opinions in ten minutes at most; try again later");
  const input = await parseJsonBody(request, SubmitOpinionRequestSchema);
  return jsonResponse(SubmitOpinionResponseSchema, { opinion: await submitOpinion(input) }, { status: 201 });
});
