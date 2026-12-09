import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { ArmoryResponseSchema } from "@/schemas/api/armory";
import { getArmory } from "@/services/server/armoryService";

/** #733: Armata's whole catalogue, every faction's units with their figures and weapons (the Armory page). */
export const GET = withRoute(async () => {
  await requireSession();
  return jsonResponse(ArmoryResponseSchema, await getArmory());
});
