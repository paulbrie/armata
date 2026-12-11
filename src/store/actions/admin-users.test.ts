import { beforeEach, describe, expect, it, vi } from "vitest";
import { $adminUsers, initialAdminUsersState } from "@/store/subjects";
import {
  authorizeEmail,
  deleteUser,
  loadAdminUsers,
  loadPendingCount,
  LOOKUP_POLL_MS,
  lookUpUser,
  setUserAccess,
  stopWatchingLookups,
  viewAs,
} from "@/store/actions/admin-users";
import { adminUsersApiClient } from "@/services/client/admin-users-api-client";
import { ApiError } from "@/services/client/base-api-client";
import type { AdminUser } from "@/schemas/entities/admin-user";

const user = (patch: Partial<AdminUser> = {}): AdminUser => ({
  id: "11111111-1111-4111-8111-111111111111",
  email: "player@example.com",
  name: "Player",
  role: "user",
  status: "pending",
  superAdmin: false,
  googleLinked: true,
  accessRequestedAt: "2026-12-07T16:00:00.000Z",
  createdAt: "2026-12-07T16:00:00.000Z",
  profile: null,
  lookup: null,
  ...patch,
});
const other = user({ id: "22222222-2222-4222-8222-222222222222", email: "ana@example.com", status: "approved", accessRequestedAt: null });

describe("admin users actions (#430)", () => {
  beforeEach(() => {
    $adminUsers.next(initialAdminUsersState());
    vi.restoreAllMocks();
  });

  it("loads every account and counts the ones waiting", async () => {
    vi.spyOn(adminUsersApiClient, "list").mockResolvedValue({ users: [user(), other] });
    await loadAdminUsers();
    expect($adminUsers.getValue()).toMatchObject({ status: "ready", pending: 1, list: [{ email: "player@example.com" }, { email: "ana@example.com" }] });
  });

  it("polls the waiting count, keeping the last one when a poll fails", async () => {
    vi.spyOn(adminUsersApiClient, "pending").mockResolvedValueOnce({ pending: 3 }).mockRejectedValueOnce(new ApiError("down", 503, "unavailable"));
    await loadPendingCount();
    expect($adminUsers.getValue().pending).toBe(3);
    await loadPendingCount();
    expect($adminUsers.getValue()).toMatchObject({ pending: 3, error: null });
  });

  it("accepts a request: the row changes in place and the count drops", async () => {
    $adminUsers.getValue().list = [user(), other];
    $adminUsers.getValue().pending = 1;
    const call = vi.spyOn(adminUsersApiClient, "setAccess").mockResolvedValue({ user: user({ status: "approved" }) });
    await setUserAccess(user().id, "approved");
    expect(call).toHaveBeenCalledWith(user().id, { status: "approved" });
    expect($adminUsers.getValue()).toMatchObject({ pending: 0, busyIds: [], list: [{ status: "approved" }, { email: "ana@example.com" }] });
  });

  it("authorises an email (listed first), and keeps a refusal's message", async () => {
    $adminUsers.getValue().list = [other];
    vi.spyOn(adminUsersApiClient, "authorize")
      .mockResolvedValueOnce({ user: user({ id: "33333333-3333-4333-8333-333333333333", email: "early@example.com", status: "approved" }) })
      .mockRejectedValueOnce(new ApiError("early@example.com is already authorised", 409, "conflict"));
    await expect(authorizeEmail("early@example.com")).resolves.toBe(true);
    expect($adminUsers.getValue().list.map((row) => row.email)).toEqual(["early@example.com", "ana@example.com"]);
    await expect(authorizeEmail("early@example.com")).resolves.toBe(false);
    expect($adminUsers.getValue()).toMatchObject({ authorizing: false, error: "early@example.com is already authorised" });
  });

  it("deletes an account", async () => {
    $adminUsers.getValue().list = [user({ status: "denied" }), other];
    vi.spyOn(adminUsersApiClient, "remove").mockResolvedValue({ ok: true });
    await deleteUser(user().id);
    expect($adminUsers.getValue().list.map((row) => row.email)).toEqual(["ana@example.com"]);
  });

  it("views the app as an account (#441): the dashboard, afresh; a refusal stays on the page", async () => {
    const call = vi.spyOn(adminUsersApiClient, "impersonate").mockResolvedValueOnce({ ok: true }).mockRejectedValueOnce(new ApiError("A super admin can't be viewed as", 403, "forbidden"));
    const navigate = vi.fn();
    await viewAs(other.id, { navigate });
    expect(call).toHaveBeenCalledWith(other.id);
    expect(navigate).toHaveBeenCalledWith("/dashboard");
    navigate.mockClear();
    $adminUsers.next(initialAdminUsersState());
    await viewAs(other.id, { navigate });
    expect(navigate).not.toHaveBeenCalled();
    expect($adminUsers.getValue()).toMatchObject({ busyIds: [], error: "A super admin can't be viewed as" });
  });

  it("looks someone up, then reads the accounts again until the lookup ends (#908)", async () => {
    vi.useFakeTimers();
    try {
      const running = { status: "running" as const, startedAt: "2026-12-11T17:00:00.000Z", finishedAt: null, summary: null, confidence: null, links: [], error: null };
      const done = { ...running, status: "done" as const, finishedAt: "2026-12-11T17:01:00.000Z", summary: "Works at Acme.", confidence: "high" as const };
      $adminUsers.getValue().list = [user(), other];
      const start = vi.spyOn(adminUsersApiClient, "lookUp").mockResolvedValue({ user: user({ lookup: running }) });
      const list = vi
        .spyOn(adminUsersApiClient, "list")
        .mockResolvedValueOnce({ users: [user({ lookup: running }), other] })
        .mockResolvedValueOnce({ users: [user({ lookup: done }), other] });
      await lookUpUser(user().id);
      expect(start).toHaveBeenCalledWith(user().id);
      expect($adminUsers.getValue().list[0].lookup?.status).toBe("running");
      await vi.advanceTimersByTimeAsync(LOOKUP_POLL_MS);
      await vi.advanceTimersByTimeAsync(LOOKUP_POLL_MS);
      expect($adminUsers.getValue().list[0].lookup).toMatchObject({ status: "done", summary: "Works at Acme." });
      // it ended: no more reading
      await vi.advanceTimersByTimeAsync(LOOKUP_POLL_MS * 3);
      expect(list).toHaveBeenCalledTimes(2);
    } finally {
      stopWatchingLookups();
      vi.useRealTimers();
    }
  });
});
