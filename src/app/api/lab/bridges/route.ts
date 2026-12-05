import { jsonResponse, withRoute } from "@/lib/api/route";
import { requireSession } from "@/lib/auth/current-session";
import { CreateBridgeResponseSchema } from "@/schemas/api/lab-bridge";
import { createBridge } from "@/services/server/labBridgeService";

/** This tab's new pairing: its code, shown once (the person gives it to the agent). */
export const POST = withRoute(async () => {
  const session = await requireSession();
  const created = await createBridge(session);
  return jsonResponse(CreateBridgeResponseSchema, created, { status: 201 });
});
