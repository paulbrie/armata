import { $tokens } from "@/store/subjects";
import {
  handleTokenBusy,
  handleTokenCreated,
  handleTokenCreating,
  handleTokenRevoked,
  handleTokenSecretDismissed,
  handleTokensFailed,
  handleTokensLoaded,
  handleTokensLoading,
} from "@/store/handlers/tokens";
import { tokensApiClient } from "@/services/client/tokens-api-client";
import type { CreateApiTokenRequest } from "@/schemas/api/tokens";

/** Loads the user's extension tokens (once at a time). */
export async function loadTokens(): Promise<void> {
  if ($tokens.getValue().status === "loading") return;
  handleTokensLoading();
  try {
    const { tokens } = await tokensApiClient.list();
    handleTokensLoaded(tokens);
  } catch (error) {
    handleTokensFailed(error);
  }
}

/** Creates a token; its secret stays in $tokens.created until dismissed. Resolves to whether it worked. */
export async function createToken(input: CreateApiTokenRequest): Promise<boolean> {
  if ($tokens.getValue().creating) return false;
  handleTokenCreating();
  try {
    const { token, secret } = await tokensApiClient.create(input);
    handleTokenCreated(token, secret);
    return true;
  } catch (error) {
    handleTokensFailed(error);
    return false;
  }
}

export function dismissTokenSecret(): void {
  if ($tokens.getValue().created) handleTokenSecretDismissed();
}

/** Revokes a token: the extension using it stops at its next call. */
export async function revokeToken(id: string): Promise<void> {
  if ($tokens.getValue().busyIds.includes(id)) return;
  handleTokenBusy(id, true);
  try {
    await tokensApiClient.revoke(id);
    handleTokenRevoked(id);
  } catch (error) {
    handleTokensFailed(error);
  } finally {
    handleTokenBusy(id, false);
  }
}
