import { $adminUsers } from "@/store/subjects";
import {
  handleAdminUserBusy,
  handleAdminUserDeleted,
  handleAdminUserSaved,
  handleAdminUsersFailed,
  handleAdminUsersLoaded,
  handleAdminUsersLoading,
  handleAuthorizing,
  handlePendingCount,
} from "@/store/handlers/admin-users";
import { adminUsersApiClient } from "@/services/client/admin-users-api-client";
import type { AccessDecision } from "@/schemas/entities/admin-user";

/** Loads every account (admins, #430), once at a time. */
export async function loadAdminUsers(): Promise<void> {
  if ($adminUsers.getValue().status === "loading") return;
  handleAdminUsersLoading();
  try {
    const { users } = await adminUsersApiClient.list();
    handleAdminUsersLoaded(users);
  } catch (error) {
    handleAdminUsersFailed(error);
  }
}

/** Asks how many requests wait (the header's badge). Quiet on failure: the badge just keeps its last count. */
export async function loadPendingCount(): Promise<void> {
  try {
    const { pending } = await adminUsersApiClient.pending();
    handlePendingCount(pending);
  } catch {
    // a failed poll shows nothing: the next one tries again
  }
}

/** Authorises an email before its owner signs in. Resolves to whether it worked. */
export async function authorizeEmail(email: string): Promise<boolean> {
  if ($adminUsers.getValue().authorizing) return false;
  handleAuthorizing();
  try {
    const { user } = await adminUsersApiClient.authorize({ email });
    handleAdminUserSaved(user);
    return true;
  } catch (error) {
    handleAdminUsersFailed(error);
    return false;
  }
}

/** Lets an account in (approved) or keeps it out (denied). */
export async function setUserAccess(id: string, status: AccessDecision): Promise<void> {
  if ($adminUsers.getValue().busyIds.includes(id)) return;
  handleAdminUserBusy(id, true);
  try {
    const { user } = await adminUsersApiClient.setAccess(id, { status });
    handleAdminUserSaved(user);
  } catch (error) {
    handleAdminUsersFailed(error);
  } finally {
    handleAdminUserBusy(id, false);
  }
}

/** Deletes an account that isn't authorised, with everything it owns. */
export async function deleteUser(id: string): Promise<void> {
  if ($adminUsers.getValue().busyIds.includes(id)) return;
  handleAdminUserBusy(id, true);
  try {
    await adminUsersApiClient.remove(id);
    handleAdminUserDeleted(id);
  } catch (error) {
    handleAdminUsersFailed(error);
  } finally {
    handleAdminUserBusy(id, false);
  }
}

/**
 * #441: the super admin views the app as this account, to try what its owner sees. Every store holds the super
 * admin's things, so `navigate` should load the page afresh (the component passes a full navigation).
 */
export async function viewAs(id: string, options: { navigate: (href: string) => void }): Promise<void> {
  if ($adminUsers.getValue().busyIds.includes(id)) return;
  handleAdminUserBusy(id, true);
  try {
    await adminUsersApiClient.impersonate(id);
  } catch (error) {
    handleAdminUsersFailed(error);
    handleAdminUserBusy(id, false);
    return;
  }
  options.navigate("/dashboard");
}
