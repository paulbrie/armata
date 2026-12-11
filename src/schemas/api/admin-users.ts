import { z } from "zod";
import { AccessDecisionSchema, AdminUserSchema, AuthorizeEmailInputSchema } from "@/schemas/entities/admin-user";

/** GET /api/admin/users: every account, the ones waiting first */
export const AdminUsersResponseSchema = z.object({ users: z.array(AdminUserSchema) });
export type AdminUsersResponse = z.output<typeof AdminUsersResponseSchema>;

/** GET /api/admin/users/pending: how many wait for an answer (the header's badge polls it) */
export const PendingUsersResponseSchema = z.object({ pending: z.number().int().nonnegative() });
export type PendingUsersResponse = z.output<typeof PendingUsersResponseSchema>;

/** POST /api/admin/users: authorise an email */
export const AuthorizeEmailRequestSchema = AuthorizeEmailInputSchema;
export type AuthorizeEmailRequest = z.input<typeof AuthorizeEmailRequestSchema>;

/** PATCH /api/admin/users/:id: accept / restore (approved) or decline / remove access (denied) */
export const SetUserAccessRequestSchema = z.object({ status: AccessDecisionSchema });
export type SetUserAccessRequest = z.input<typeof SetUserAccessRequestSchema>;

/** POST, PATCH: the account as it is now */
export const AdminUserResponseSchema = z.object({ user: AdminUserSchema });
export type AdminUserResponse = z.output<typeof AdminUserResponseSchema>;

/** POST /api/admin/users/:id/lookup (#908): starts a web lookup of who the account is; the account, its lookup running */
export const LookUpUserResponseSchema = AdminUserResponseSchema;
