import { createGpuEngine } from "./gpu/engine";
import { webGpu } from "./gpu/webgpu";
import { createLead } from "./lead";
import type { FromLead, ToLead } from "./protocol";

/** #469, the /lite training's lead worker (`lead.ts`): the networks, their update, the battles handed out (#470: or played on the GPU). */

const scope = self as unknown as { onmessage: ((event: MessageEvent<ToLead>) => void) | null; postMessage: (message: FromLead) => void };

const gpu = webGpu(self);
const lead = createLead(
  (message) => scope.postMessage(message),
  () => performance.now(),
  gpu ? () => createGpuEngine(gpu) : undefined,
);
scope.onmessage = (event) => lead.receive(event.data);
