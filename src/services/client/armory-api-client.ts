import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import { ArmoryResponseSchema, type ArmoryResponse } from "@/schemas/api/armory";

/** #733: Armata's catalogue (the Armory page). */
export class ArmoryApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/armory", fetcher, basePath);
  }

  load(): Promise<ArmoryResponse> {
    return this.get("", ArmoryResponseSchema);
  }
}

export const armoryApiClient = new ArmoryApiClient();
