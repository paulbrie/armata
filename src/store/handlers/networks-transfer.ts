import { batch } from "subjecto";
import { ZodError } from "zod";
import { $networksTransfer } from "@/store/subjects";
import { agentsErrorMessage } from "@/store/handlers/agents";
import type { NetworksImportResponse } from "@/schemas/api/admin-networks";

// $networksTransfer: the super admins' card moving every network to another server (#441). No I/O here.

export function handleNetworksImporting(): void {
  batch(() => {
    const state = $networksTransfer.getValue();
    state.importing = true;
    state.result = null;
    state.error = null;
  });
}

export function handleNetworksImported(result: NetworksImportResponse): void {
  batch(() => {
    const state = $networksTransfer.getValue();
    state.importing = false;
    state.result = result;
  });
}

/** A file that isn't an export reads as such; anything else as the server put it. */
export function handleNetworksImportFailed(error: unknown): void {
  batch(() => {
    const state = $networksTransfer.getValue();
    state.importing = false;
    state.error =
      error instanceof SyntaxError || error instanceof ZodError ? "That file isn't an export of networks (GET /api/admin/networks)" : agentsErrorMessage(error);
  });
}
