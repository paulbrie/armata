import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import { PublicArenaResponseSchema, type PublicArenaResponse } from "@/schemas/api/agents";

/** #945: the home page's arena, the latest duel series' score (anyone). */
export class ArenaApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/public", fetcher, basePath);
  }

  arena(): Promise<PublicArenaResponse> {
    return this.get("/arena", PublicArenaResponseSchema);
  }
}

export const arenaApiClient = new ArenaApiClient();
