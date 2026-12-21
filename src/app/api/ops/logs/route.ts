import { opsRoute } from "@/lib/api/ops";
import { OpsLogsSchema } from "@/schemas/api/ops";
import { readOpsLogs } from "@/services/server/opsService";
export const GET = opsRoute("/api/ops/logs", OpsLogsSchema, readOpsLogs);
