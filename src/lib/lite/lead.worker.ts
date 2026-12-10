import { withBasePath } from "@/lib/base-path";
import { mapQueryOf, type MapRef } from "./armata/protocol";
import { createLead } from "./lead";
import { loadMapRetrying } from "./map-load";
import type { FromLead, ToLead } from "./protocol";

/** #469, the /lite training's lead worker (`lead.ts`): the networks, their update, the battles handed out (#733: Armata's, on the server's maps). */

const scope = self as unknown as { onmessage: ((event: MessageEvent<ToLead>) => void) | null; postMessage: (message: FromLead) => void };

/** A map as the lab's page gets it (the person's session: the worker's requests carry its cookie), the rate limit waited out. */
const loadMap = (map: MapRef) => loadMapRetrying(withBasePath(`/api/lab/maps/${map.seed}${mapQueryOf(map)}`), (url) => fetch(url, { credentials: "same-origin" }));

const lead = createLead((message) => scope.postMessage(message), () => performance.now(), loadMap);
scope.onmessage = (event) => lead.receive(event.data);
