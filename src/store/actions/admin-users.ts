import { $adminUsers } from "@/store/subjects";
import {
  handleAdminUserBusy,
  handleAdminUserDeleted,
  handleAdminUserSaved,
  handleAdminUsersFailed,
  handleAdminUsersLoaded,
  handleAdminUsersLoading,
  handleAdminUsersRefreshed,
  handleAuthorizing,
  handlePendingCount,
} from "@/store/handlers/admin-users";
import { adminUsersApiClient } from "@/services/client/admin-users-api-client";
import type { AccessDecision } from "@/schemas/entities/admin-user";

/** Changes the page made to the accounts (#916): a reading of them that crossed one is dropped, being older. */
let changes = 0;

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
  } finally {
    changes += 1;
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
    changes += 1;
    handleAdminUserBusy(id, false);
  }
}

/** #925: lets an account's agents play any user's network, or only its own and those shown on /networks. */
export async function setUserSeesAllNetworks(id: string, on: boolean): Promise<void> {
  if ($adminUsers.getValue().busyIds.includes(id)) return;
  handleAdminUserBusy(id, true);
  try {
    const { user } = await adminUsersApiClient.setSeesAllNetworks(id, on);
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
    changes += 1;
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

/** How often the page reads the accounts again while a lookup runs (#908), and for how long at most. */
export const LOOKUP_POLL_MS = 4000;
const LOOKUP_POLL_MAX_MS = 6 * 60 * 1000;
/** The poll under way (null: none), and which: stopping one makes it a stale one, whose reading in flight schedules nothing. */
let lookupPoll: { id: number; timer: ReturnType<typeof setTimeout> | null } | null = null;
let polls = 0;

const lookupRunning = () => $adminUsers.getValue().list.some((user) => user.lookup?.status === "running");

/**
 * The accounts read again, quietly (#916): no "loading", the page's error kept, a failure shown nowhere (the next one
 * tries again); a reading that crossed a change of the page's (or answers while one is in flight) is dropped, being older.
 */
async function refreshAdminUsers(): Promise<void> {
  const before = changes;
  try {
    const { users } = await adminUsersApiClient.list();
    const state = $adminUsers.getValue();
    if (changes !== before || state.busyIds.length > 0 || state.authorizing) return;
    handleAdminUsersRefreshed(users);
  } catch {
    // quiet: the next reading tries again
  }
}

/** Reads the accounts again every few seconds while a lookup runs, then stops (one poll at a time). */
function watchLookups(): void {
  if (lookupPoll) return;
  const poll = { id: ++polls, timer: null as ReturnType<typeof setTimeout> | null };
  lookupPoll = poll;
  const until = Date.now() + LOOKUP_POLL_MAX_MS;
  const tick = () => {
    // stopped meanwhile (the page left, its reading still in flight): nothing more
    if (lookupPoll?.id !== poll.id) return;
    if (!lookupRunning() || Date.now() > until) {
      lookupPoll = null;
      return;
    }
    poll.timer = setTimeout(() => {
      poll.timer = null;
      void refreshAdminUsers().then(tick);
    }, LOOKUP_POLL_MS);
  };
  tick();
}

/** Stops reading the accounts again (the page left), a reading in flight included. */
export function stopWatchingLookups(): void {
  if (lookupPoll?.timer) clearTimeout(lookupPoll.timer);
  lookupPoll = null;
}

/**
 * #908: looks up on the web who an account's owner probably is. The server starts it and the account comes back
 * with its lookup running; the page reads it again until it ends.
 */
export async function lookUpUser(id: string): Promise<void> {
  if ($adminUsers.getValue().busyIds.includes(id)) return;
  handleAdminUserBusy(id, true);
  try {
    const { user } = await adminUsersApiClient.lookUp(id);
    handleAdminUserSaved(user);
  } catch (error) {
    handleAdminUsersFailed(error);
  } finally {
    changes += 1;
    handleAdminUserBusy(id, false);
  }
  watchLookups();
}

/** After the accounts load: keep reading them while a lookup runs (one started before the page opened, too). */
export function watchLookupsIfRunning(): void {
  if (lookupRunning()) watchLookups();
}
