import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import { NetworksExportSchema, NetworksImportResponseSchema, type NetworksImportResponse } from "@/schemas/api/admin-networks";

/** #441: every network from one server to another (super admins). The export is a plain download (`exportPath`). */
export class AdminNetworksApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/admin/networks", fetcher, basePath);
  }

  /** An export file's contents (parsed JSON): checked here first, so a wrong file says so before it's sent. */
  import(file: unknown): Promise<NetworksImportResponse> {
    return this.post("", NetworksImportResponseSchema, NetworksExportSchema.parse(file));
  }
}

export const adminNetworksApiClient = new AdminNetworksApiClient();
