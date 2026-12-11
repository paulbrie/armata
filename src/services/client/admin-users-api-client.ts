import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import { OkResponseSchema, type OkResponse } from "@/schemas/api/common";
import {
  AdminUserResponseSchema,
  AdminUsersResponseSchema,
  AuthorizeEmailRequestSchema,
  LookUpUserResponseSchema,
  PendingUsersResponseSchema,
  SetSeesAllNetworksRequestSchema,
  SetUserAccessRequestSchema,
  type AdminUserResponse,
  type AdminUsersResponse,
  type AuthorizeEmailRequest,
  type PendingUsersResponse,
  type SetUserAccessRequest,
} from "@/schemas/api/admin-users";

/** The admins' Users page (#430): who may sign in. */
export class AdminUsersApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/admin/users", fetcher, basePath);
  }

  list(): Promise<AdminUsersResponse> {
    return this.get("", AdminUsersResponseSchema);
  }

  pending(): Promise<PendingUsersResponse> {
    return this.get("/pending", PendingUsersResponseSchema);
  }

  authorize(input: AuthorizeEmailRequest): Promise<AdminUserResponse> {
    return this.post("", AdminUserResponseSchema, AuthorizeEmailRequestSchema.parse(input));
  }

  setAccess(id: string, input: SetUserAccessRequest): Promise<AdminUserResponse> {
    return this.patch(`/${encodeURIComponent(id)}`, AdminUserResponseSchema, SetUserAccessRequestSchema.parse(input));
  }

  /** #925: its agents may play any user's network (or only its own and the shared ones) */
  setSeesAllNetworks(id: string, seesAllNetworks: boolean): Promise<AdminUserResponse> {
    return this.patch(`/${encodeURIComponent(id)}`, AdminUserResponseSchema, SetSeesAllNetworksRequestSchema.parse({ seesAllNetworks }));
  }

  /** #908: starts a web lookup of who the account is (it comes back running) */
  lookUp(id: string): Promise<AdminUserResponse> {
    return this.post(`/${encodeURIComponent(id)}/lookup`, LookUpUserResponseSchema);
  }

  /** #441: this session views the app as the account (super admins) */
  impersonate(id: string): Promise<OkResponse> {
    return this.post(`/${encodeURIComponent(id)}/impersonation`, OkResponseSchema);
  }

  remove(id: string): Promise<OkResponse> {
    return this.delete(`/${encodeURIComponent(id)}`, OkResponseSchema);
  }
}

export const adminUsersApiClient = new AdminUsersApiClient();
