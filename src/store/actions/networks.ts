import { $auth, $networks } from "@/store/subjects";
import {
  handleExposedLoaded,
  handleExposedLoading,
  handleMineCleared,
  handleMineLoaded,
  handleMineLoading,
  handleNetworkBusy,
  handleNetworkExposed,
  handleNetworksFailed,
} from "@/store/handlers/networks";
import { loadCurrentUser } from "@/store/actions/auth";
import { exposedNetworksApiClient, networksApiClient } from "@/services/client/tnn-api-client";

/** The networks their owners expose (anyone may see them). */
export async function loadExposedNetworks(): Promise<void> {
  if ($networks.getValue().status === "loading") return;
  handleExposedLoading();
  try {
    const { networks } = await exposedNetworksApiClient.list();
    handleExposedLoaded(networks);
  } catch (error) {
    handleNetworksFailed(error);
  }
}

/** Your kept networks, to pick which to expose: only when signed in. */
export async function loadMyNetworks(): Promise<void> {
  if ($auth.getValue().status !== "authenticated") {
    handleMineCleared();
    return;
  }
  if ($networks.getValue().mineStatus === "loading") return;
  handleMineLoading();
  try {
    const { networks } = await networksApiClient.list();
    handleMineLoaded(networks);
  } catch (error) {
    handleNetworksFailed(error);
  }
}

/** The page opens: who is here (signed in or not, no redirect: the page is public), then both lists. */
export async function openNetworksPage(): Promise<void> {
  const exposed = loadExposedNetworks();
  if ($auth.getValue().status === "unknown") await loadCurrentUser();
  await Promise.all([exposed, loadMyNetworks()]);
}

/** Shows one of your networks on the page, or takes it off; then the public list again. */
export async function setNetworkExposed(id: string, exposed: boolean): Promise<void> {
  if ($networks.getValue().busyIds.includes(id)) return;
  handleNetworkBusy(id, true);
  try {
    const { network } = await networksApiClient.expose(id, { exposed });
    handleNetworkExposed(network);
  } catch (error) {
    handleNetworksFailed(error);
    return;
  } finally {
    handleNetworkBusy(id, false);
  }
  await loadExposedNetworks();
}
