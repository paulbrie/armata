import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import {
  LiteNetworkResponseSchema,
  LiteNetworkSummaryResponseSchema,
  LiteNetworksResponseSchema,
  type LiteNetworkResponse,
  type LiteNetworkSummary,
} from "@/schemas/api/lite";
import { OkResponseSchema, type OkResponse } from "@/schemas/api/common";
import type { LiteSave } from "@/schemas/entities/lite";

/** /lite's networks saved on the server (the signed-in user's). */
export class LiteNetworksApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/lite/networks", fetcher, basePath);
  }

  list(): Promise<{ networks: LiteNetworkSummary[] }> {
    return this.get("", LiteNetworksResponseSchema);
  }

  /** the save goes as the page holds it (the server checks it as Import does) */
  save(name: string, save: LiteSave): Promise<{ network: LiteNetworkSummary }> {
    return this.post("", LiteNetworkSummaryResponseSchema, { name, save });
  }

  load(id: string): Promise<LiteNetworkResponse> {
    return this.get(`/${encodeURIComponent(id)}`, LiteNetworkResponseSchema);
  }

  remove(id: string): Promise<OkResponse> {
    return this.delete(`/${encodeURIComponent(id)}`, OkResponseSchema);
  }
}

export const liteNetworksApiClient = new LiteNetworksApiClient();
