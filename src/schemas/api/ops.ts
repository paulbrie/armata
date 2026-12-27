import { z } from "zod";
import { AgentLogLevelSchema } from "@/schemas/entities/agent";
import { DuelDebugSchema } from "@/schemas/entities/peer";
import { PublicSeriesSchema } from "@/schemas/entities/duel";

const processName = z.enum(["server", "worker"]);
export const OpsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  since: z.iso.datetime({ offset: true }).transform((s) => new Date(s)).optional(),
  level: AgentLogLevelSchema.optional(),
  q: z.string().max(200).optional(),
  process: processName.optional(),
});
export type OpsQuery = z.output<typeof OpsQuerySchema>;

const optionalText = z.string().nullable();
const seat = z.object({ room: z.string(), seat: optionalText });
const build = z.object({ value: z.string(), at: z.string() }).nullable();
const mode = z.enum(["legacy", "registered"]);
export const WorkerSchema = z.object({
  startedAt: z.string(), mode, build, dropped: z.number(),
  agents: z.record(z.string(), z.object({
    runningSince: optionalText, onlineSince: optionalText, lastSeat: seat.nullable(), lastError: optionalText,
  })),
});
export const OpsStatusSchema = z.object({
  commit: optionalText, version: z.string(), databaseHealthy: z.boolean(),
  server: z.object({ startedAt: z.string(), uptimeSeconds: z.number(), dropped: z.number() }),
  worker: z.object({
    seen: optionalText, fresh: z.boolean(), startedAt: optionalText, uptimeSeconds: z.number().nullable(),
    mode: mode.nullable(), dropped: z.number().nullable(),
  }),
  build,
  env: z.object({
    ARMATA_KEY: z.boolean(), ARMATA_OWNER_EMAIL: z.boolean(), ARMATA_LOBBY_URL: z.boolean(),
    lobbyOverridden: z.boolean(), AGENT_WORKER: z.boolean(),
  }),
});
export const OpsAgentsSchema = z.object({
  agents: z.array(z.object({
    id: z.string(), name: z.string(), enabled: z.boolean(), status: z.string(), detail: optionalText,
    running: z.boolean(), online: z.boolean(), runningSince: optionalText, onlineSince: optionalText,
    lastError: optionalText, lastSeat: seat.nullable(), room: optionalText, battle: optionalText,
    lastSeenAt: optionalText, createdAt: z.string(),
  })),
});
export const OpsDuelsSchema = z.object({
  series: z.array(PublicSeriesSchema.pick({
    id: true, active: true, createdAt: true, first: true, second: true, wins: true, draws: true, failed: true,
  }).extend({
    failuresCounted: z.number(), pauseMs: z.number(), retryAt: optionalText, remainingMs: z.number(),
  })),
  duels: z.array(DuelDebugSchema.extend({ id: z.string(), seriesId: optionalText })),
});
export const OpsLogsSchema = z.object({
  logs: z.array(z.object({ time: z.string(), process: processName, level: AgentLogLevelSchema, line: z.string() })),
});
export const OpsIndexSchema = z.object({ endpoints: z.array(z.string()) });
