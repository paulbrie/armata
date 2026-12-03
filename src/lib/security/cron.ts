import "server-only";
import { timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";

/**
 * For /api/cron/* route handlers (listed `public: true, csrfExempt: true` in routes-control.ts):
 * true only for `Authorization: Bearer <CRON_SECRET>`. Always false while CRON_SECRET is unset.
 *
 *   export const POST = withRoute(async (request) => {
 *     if (!verifyCronRequest(request)) throw new UnauthorizedError();
 *     …
 *   });
 */
export function verifyCronRequest(request: Request, secret: string | undefined = env.CRON_SECRET): boolean {
  if (!secret) return false;
  const header = request.headers.get("authorization") ?? "";
  const expected = Buffer.from(`Bearer ${secret}`);
  const received = Buffer.from(header);
  return received.length === expected.length && timingSafeEqual(received, expected);
}
