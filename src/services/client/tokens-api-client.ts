import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import {
  ApiTokensResponseSchema,
  CreateApiTokenRequestSchema,
  CreateApiTokenResponseSchema,
  type ApiTokensResponse,
  type CreateApiTokenRequest,
  type CreateApiTokenResponse,
} from "@/schemas/api/tokens";
import { OkResponseSchema, type OkResponse } from "@/schemas/api/common";

/** The signed-in user's browser-extension tokens. */
export class TokensApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/tokens", fetcher, basePath);
  }

  list(): Promise<ApiTokensResponse> {
    return this.get("", ApiTokensResponseSchema);
  }

  create(input: CreateApiTokenRequest): Promise<CreateApiTokenResponse> {
    return this.post("", CreateApiTokenResponseSchema, CreateApiTokenRequestSchema.parse(input));
  }

  revoke(id: string): Promise<OkResponse> {
    return this.delete(`/${encodeURIComponent(id)}`, OkResponseSchema);
  }
}

export const tokensApiClient = new TokensApiClient();
