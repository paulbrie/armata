import { z } from "zod";

// Imported by src/lib/db/schema.ts with a relative path (drizzle-kit doesn't resolve the "@/" alias), so it only imports zod.
export const ROLES = ["admin", "user"] as const;

export const RoleSchema = z.enum(ROLES);
export type Role = z.output<typeof RoleSchema>;
