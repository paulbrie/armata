import { opsRoute } from "@/lib/api/ops";
import { OpsStatusSchema } from "@/schemas/api/ops";
import { opsStatus } from "@/services/server/opsService";
export const GET = opsRoute("/api/ops/status", OpsStatusSchema, opsStatus);
