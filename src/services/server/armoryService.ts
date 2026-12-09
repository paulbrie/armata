import "server-only";
import { armoryOf } from "@/lib/armata/armory";
import type { ArmoryResponse } from "@/schemas/api/armory";
import { catalogueBriefing } from "@/services/server/labMapsService";

/**
 * #733, the Armory: Armata's whole catalogue (every faction's units with their figures and weapons), read from a
 * battle's briefing the server makes with Armata's own command line. Kept for the process: the catalogue changes only
 * when the simulation is fetched again (a deploy).
 */

let kept: Promise<ArmoryResponse> | null = null;

export function getArmory(): Promise<ArmoryResponse> {
  kept ??= catalogueBriefing().then((briefing) => ({ units: armoryOf(briefing) }));
  // a failure isn't kept: the next request tries again
  kept.catch(() => {
    kept = null;
  });
  return kept;
}

/** Tests: forget the catalogue kept. */
export function forgetArmory(): void {
  kept = null;
}
