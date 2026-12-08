import { withBasePath } from "@/lib/base-path";
import { LabMapResponseSchema } from "@/schemas/api/tnn";
import type { MapRef } from "./armata/protocol";
import { createLead } from "./lead";
import type { FromLead, ToLead } from "./protocol";

/** #469, the /lite training's lead worker (`lead.ts`): the networks, their update, the battles handed out (#733: Armata's, on the server's maps). */

const scope = self as unknown as { onmessage: ((event: MessageEvent<ToLead>) => void) | null; postMessage: (message: FromLead) => void };

/** A map as the lab's page gets it (the person's session: the worker's requests carry its cookie). */
async function loadMap(map: MapRef) {
  const query = map.duel ? "?duel=1" : `?difficulty=${map.difficulty}`;
  const response = await fetch(withBasePath(`/api/lab/maps/${map.seed}${query}`), { credentials: "same-origin" });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(body?.error?.message ?? `HTTP ${response.status}`);
  }
  return LabMapResponseSchema.parse(await response.json()).map;
}

const lead = createLead((message) => scope.postMessage(message), () => performance.now(), loadMap);
scope.onmessage = (event) => lead.receive(event.data);
