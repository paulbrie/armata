import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import { MeResponseSchema, type MeResponse } from "@/schemas/api/auth";
import { OkResponseSchema, type OkResponse } from "@/schemas/api/common";

export class AuthApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/auth", fetcher, basePath);
  }

  logout(): Promise<OkResponse> {
    return this.post("/logout", OkResponseSchema);
  }

  me(): Promise<MeResponse> {
    return this.get("/me", MeResponseSchema);
  }
}

export const authApiClient = new AuthApiClient();
