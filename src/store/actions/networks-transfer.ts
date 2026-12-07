import { $networksTransfer } from "@/store/subjects";
import { handleNetworksImported, handleNetworksImportFailed, handleNetworksImporting } from "@/store/handlers/networks-transfer";
import { adminNetworksApiClient } from "@/services/client/admin-networks-api-client";

/** #441: imports an export file (its text) from another server: the networks not here yet. */
export async function importNetworksFile(text: string): Promise<void> {
  if ($networksTransfer.getValue().importing) return;
  handleNetworksImporting();
  try {
    handleNetworksImported(await adminNetworksApiClient.import(JSON.parse(text)));
  } catch (error) {
    handleNetworksImportFailed(error);
  }
}
