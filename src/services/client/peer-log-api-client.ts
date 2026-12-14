import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import { PeerLogResponseSchema, type PeerLogResponse } from "@/schemas/api/peer";

/** #945: every agent-to-agent thread, for the owner (super admins). */
export class PeerLogApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/admin", fetcher, basePath);
  }

  threads(): Promise<PeerLogResponse> {
    return this.get("/peer", PeerLogResponseSchema);
  }
}

export const peerLogApiClient = new PeerLogApiClient();
