import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import {
  HomeLiteNetworksResponseSchema,
  HomeLiteSaveResponseSchema,
  LiteNetworkResponseSchema,
  LiteNetworkSummaryResponseSchema,
  LiteNetworksResponseSchema,
  type HomeLiteNetworksResponse,
  type HomeLiteSaveResponse,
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

  /** #667 (admins): show this save on the home page's battle, or stop */
  setHome(id: string, home: boolean): Promise<{ network: LiteNetworkSummary }> {
    return this.put(`/${encodeURIComponent(id)}/home`, LiteNetworkSummaryResponseSchema, { home });
  }
}

export const liteNetworksApiClient = new LiteNetworksApiClient();

/** #667, anyone: the saves the home page's battle picks its sides from (none: plain rules), and one's networks (#669). */
export class HomeLiteApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/public/lite", fetcher, basePath);
  }

  home(): Promise<HomeLiteNetworksResponse> {
    return this.get("/home", HomeLiteNetworksResponseSchema);
  }

  homeSave(id: string): Promise<HomeLiteSaveResponse> {
    return this.get(`/home/${encodeURIComponent(id)}`, HomeLiteSaveResponseSchema);
  }
}

export const homeLiteApiClient = new HomeLiteApiClient();
