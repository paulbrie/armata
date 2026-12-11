import { batch } from "subjecto";
import { $adminUsers } from "@/store/subjects";
import { agentsErrorMessage } from "@/store/handlers/agents";
import type { AdminUser } from "@/schemas/entities/admin-user";

// $adminUsers: the admins' Users page and the header's badge (#430). No I/O here.

const countPending = (list: readonly AdminUser[]) => list.filter((user) => user.status === "pending").length;

export function handleAdminUsersLoading(): void {
  batch(() => {
    const state = $adminUsers.getValue();
    state.status = "loading";
    state.error = null;
  });
}

export function handleAdminUsersLoaded(list: AdminUser[]): void {
  batch(() => {
    const state = $adminUsers.getValue();
    state.list = list;
    state.status = "ready";
    state.error = null;
    state.pending = countPending(list);
  });
}

/**
 * #916: the accounts read again while a lookup runs: the list and its count only (an error the page shows, from Accept,
 * Decline or Delete, stays; the action drops a reading that crossed a change).
 */
export function handleAdminUsersRefreshed(list: AdminUser[]): void {
  batch(() => {
    const state = $adminUsers.getValue();
    state.list = list;
    state.pending = countPending(list);
  });
}

export function handleAdminUsersFailed(error: unknown): void {
  batch(() => {
    const state = $adminUsers.getValue();
    state.status = state.status === "loading" ? "error" : state.status;
    state.authorizing = false;
    state.error = agentsErrorMessage(error);
  });
}

export function handlePendingCount(pending: number): void {
  $adminUsers.getValue().pending = pending;
}

export function handleAuthorizing(): void {
  batch(() => {
    const state = $adminUsers.getValue();
    state.authorizing = true;
    state.error = null;
  });
}

/** An account as it is now (authorised, accepted, declined): replaced in place, or listed first when new. */
export function handleAdminUserSaved(user: AdminUser): void {
  batch(() => {
    const state = $adminUsers.getValue();
    const index = state.list.findIndex((row) => row.id === user.id);
    if (index >= 0) state.list[index] = user;
    else state.list.unshift(user);
    state.authorizing = false;
    state.error = null;
    state.pending = countPending(state.list);
  });
}

export function handleAdminUserDeleted(id: string): void {
  batch(() => {
    const state = $adminUsers.getValue();
    const index = state.list.findIndex((row) => row.id === id);
    if (index >= 0) state.list.splice(index, 1);
    state.pending = countPending(state.list);
  });
}

export function handleAdminUserBusy(id: string, busy: boolean): void {
  const state = $adminUsers.getValue();
  const index = state.busyIds.indexOf(id);
  if (busy && index < 0) state.busyIds.push(id);
  if (!busy && index >= 0) state.busyIds.splice(index, 1);
}
