import { z } from "zod";

// Imported by src/lib/db/schema.ts with a relative path (drizzle-kit doesn't resolve the "@/" alias), so it only imports zod.
export const ROLES = ["admin", "user"] as const;

export const RoleSchema = z.enum(ROLES);
export type Role = z.output<typeof RoleSchema>;

/**
 * Whether an account may sign in (#430): a new Google account waits for an admin (`pending`), who accepts it
 * (`approved`) or declines it (`denied`); taking access away later sets `denied` too.
 */
export const USER_STATUSES = ["pending", "approved", "denied"] as const;

export const UserStatusSchema = z.enum(USER_STATUSES);
export type UserStatus = z.output<typeof UserStatusSchema>;
