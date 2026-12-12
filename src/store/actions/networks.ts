import { $auth, $networks } from "@/store/subjects";
import {
  handleGroupExposed,
  handleGroupsLoaded,
  handleGroupsLoading,
  handleMineGroupsLoaded,
  handleMineGroupsLoading,
  handleExposedLoaded,
  handleExposedLoading,
  handleMineCleared,
  handleMineLoaded,
  handleMineLoading,
  handleNetworkBusy,
  handleNetworkExposed,
  handleNetworksFailed,
  handleModuleFile,
  handleModuleLoaded,
  handleModuleLoading,
} from "@/store/handlers/networks";
import { loadCurrentUser } from "@/store/actions/auth";
import { exposedNetworksApiClient, moduleSourcesApiClient, networksApiClient } from "@/services/client/tnn-api-client";
import { exposedLiteApiClient, liteNetworksApiClient } from "@/services/client/lite-networks-api-client";
import { TINY_SAVE_VERSION } from "@/schemas/entities/lite";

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

/** The battlegroups their owners show (anyone may see them). */
export async function loadExposedGroups(): Promise<void> {
  if ($networks.getValue().groupsStatus === "loading") return;
  handleGroupsLoading();
  try {
    const { networks } = await exposedLiteApiClient.list();
    handleGroupsLoaded(networks);
  } catch (error) {
    handleNetworksFailed(error);
  }
}

/** Your saves of Armata's battles (a save of lite's own simulator plays nowhere now), to pick which to show: only when signed in. */
export async function loadMyGroups(): Promise<void> {
  if ($auth.getValue().status !== "authenticated") {
    handleMineCleared();
    return;
  }
  if ($networks.getValue().mineGroupsStatus === "loading") return;
  handleMineGroupsLoading();
  try {
    const { networks } = await liteNetworksApiClient.list();
    handleMineGroupsLoaded(networks.filter((network) => network.version > TINY_SAVE_VERSION));
  } catch (error) {
    handleNetworksFailed(error);
  }
}

/** The page opens: who is here (signed in or not, no redirect: the page is public), then the lists. */
export async function openNetworksPage(): Promise<void> {
  const shown = Promise.all([loadExposedGroups(), loadExposedNetworks()]);
  if ($auth.getValue().status === "unknown") await loadCurrentUser();
  await Promise.all([shown, loadMyGroups(), loadMyNetworks()]);
}

/** Shows one of your battlegroups on the page, or takes it off; then the public list again. */
export async function setGroupExposed(id: string, exposed: boolean): Promise<void> {
  if ($networks.getValue().busyIds.includes(id)) return;
  handleNetworkBusy(id, true);
  try {
    const { network } = await liteNetworksApiClient.setExposed(id, exposed);
    handleGroupExposed(network);
  } catch (error) {
    handleNetworksFailed(error);
    return;
  } finally {
    handleNetworkBusy(id, false);
  }
  await loadExposedGroups();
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

/** #932: the files the player module is built from (once: they change only with a deploy). */
export async function loadModuleSources(): Promise<void> {
  const { moduleStatus } = $networks.getValue();
  if (moduleStatus === "loading" || moduleStatus === "ready") return;
  handleModuleLoading();
  try {
    handleModuleLoaded(await moduleSourcesApiClient.playerModule());
  } catch (error) {
    handleNetworksFailed(error);
  }
}

/** Shows one of the module's files (by its path). */
export function showModuleFile(path: string): void {
  handleModuleFile(path);
}
