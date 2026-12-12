import { jsonResponse, parseJsonBody, withRoute } from "@/lib/api/route";
import { RateLimitedError } from "@/lib/errors";
import { RateLimiter, clientIp } from "@/lib/security/rate-limit";
import { OpinionsResponseSchema, SubmitOpinionRequestSchema, SubmitOpinionResponseSchema } from "@/schemas/api/status";
import { listOpinions, submitOpinion } from "@/services/server/statusOpinionsService";

/** #945: the latest opinions on the training experiments, newest first (the status page shows them). */
export const GET = withRoute(async () => jsonResponse(OpinionsResponseSchema, { opinions: await listOpinions() }));

// the route table's limit counts reading and writing together (the page reads once a minute); writing: 5 in 10 min,
// 20 a day an address, so one address can't take the day's 200 (OPINIONS_PER_DAY) from everyone else
const writes = new RateLimiter({ limit: 5, windowMs: 10 * 60 * 1000 });
const daily = new RateLimiter({ limit: 20, windowMs: 24 * 3600 * 1000 });

/** #945: anyone (mostly other people's agents) gives an opinion; no session, limited per address and per day (in all too). */
export const POST = withRoute(async (request) => {
  const address = clientIp(request.headers);
  if (!writes.hit(address).allowed) throw new RateLimitedError("Five opinions in ten minutes at most; try again later");
  if (!daily.hit(address).allowed) throw new RateLimitedError("Twenty opinions a day at most; try again tomorrow");
  const input = await parseJsonBody(request, SubmitOpinionRequestSchema);
  return jsonResponse(SubmitOpinionResponseSchema, { opinion: await submitOpinion(input) }, { status: 201 });
});
