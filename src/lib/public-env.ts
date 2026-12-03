import { z } from "zod";
import { BasePathSchema } from "@/schemas/common/base-path";

/**
 * The build-time public subset of the environment, safe in client bundles. next.config.ts inlines
 * `process.env.APP_BASE_PATH` (from NEXT_BASE_PATH); this is the only other file besides src/lib/env.ts
 * that reads process.env.
 */
const PublicEnvSchema = z.object({
  basePath: BasePathSchema,
});

export const publicEnv = PublicEnvSchema.parse({
  basePath: process.env.APP_BASE_PATH ?? "",
});
