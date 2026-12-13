import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import {
  IMPORT_PART_MAX_BYTES,
  IMPORT_PART_MAX_LITE_NETWORKS,
  IMPORT_PART_MAX_NETWORKS,
  NetworksExportSchema,
  NetworksImportResponseSchema,
  type NetworksExport,
  type NetworksImportRequest,
  type NetworksImportResponse,
} from "@/schemas/api/admin-networks";

/**
 * An export file in parts small enough to post (#446: the proxy cuts request bodies beyond 10 MB): at most
 * IMPORT_PART_MAX_NETWORKS tiny nets, IMPORT_PART_MAX_LITE_NETWORKS of Training's (#945) and about
 * IMPORT_PART_MAX_BYTES of JSON each, in the file's order (the tiny nets first). Always one part at least (an empty file
 * too). A network larger than a part on its own goes alone.
 */
export function importParts(file: NetworksExport): NetworksImportRequest[] {
  const parts: NetworksImportRequest[] = [];
  let networks: NetworksExport["networks"] = [];
  let lite: NonNullable<NetworksExport["liteNetworks"]> = [];
  let bytes = 0;
  const cut = () => {
    parts.push({ ...file, networks, ...(file.liteNetworks ? { liteNetworks: lite } : {}) });
    networks = [];
    lite = [];
    bytes = 0;
  };
  for (const network of file.networks) {
    const size = JSON.stringify(network).length + 1;
    if (networks.length && (networks.length >= IMPORT_PART_MAX_NETWORKS || bytes + size > IMPORT_PART_MAX_BYTES)) cut();
    networks.push(network);
    bytes += size;
  }
  for (const network of file.liteNetworks ?? []) {
    const size = JSON.stringify(network).length + 1;
    if ((networks.length || lite.length) && (lite.length >= IMPORT_PART_MAX_LITE_NETWORKS || bytes + size > IMPORT_PART_MAX_BYTES)) cut();
    lite.push(network);
    bytes += size;
  }
  cut();
  return parts;
}

/** #441: every network from one server to another (super admins). The export is a plain download (`exportPath`). */
export class AdminNetworksApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/admin/networks", fetcher, basePath);
  }

  /**
   * An export file's contents (parsed JSON): checked here first, so a wrong file says so before it's sent. A large one
   * goes in parts, one after the other; the answer adds them up. Each part is an import of its own: if one fails, the
   * ones before stay, and importing the file again skips them.
   */
  async import(file: unknown): Promise<NetworksImportResponse> {
    const total: NetworksImportResponse = { imported: 0, skipped: 0, toImporter: 0, full: 0 };
    for (const part of importParts(NetworksExportSchema.parse(file))) {
      const done = await this.post("", NetworksImportResponseSchema, part);
      total.imported += done.imported;
      total.skipped += done.skipped;
      total.toImporter += done.toImporter;
      total.full += done.full;
    }
    return total;
  }
}

export const adminNetworksApiClient = new AdminNetworksApiClient();
