import { createLead } from "./lead";
import type { FromLead, ToLead } from "./protocol";

/** #469, the /lite training's lead worker (`lead.ts`): the networks, their update, the battles handed out. */

const scope = self as unknown as { onmessage: ((event: MessageEvent<ToLead>) => void) | null; postMessage: (message: FromLead) => void };

const lead = createLead((message) => scope.postMessage(message), () => performance.now());
scope.onmessage = (event) => lead.receive(event.data);
