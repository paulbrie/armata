import { beforeEach, describe, expect, it, vi } from "vitest";
import { $auth, initialAuthState } from "@/store/subjects";
import { loadCurrentUser, logout, stopViewingAs } from "@/store/actions/auth";
import { authApiClient } from "@/services/client/auth-api-client";
import { ApiError } from "@/services/client/base-api-client";
import type { PublicUser } from "@/schemas/entities/user";

const user: PublicUser = {
  id: "6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f",
  email: "ana@example.com",
  role: "user",
  createdAt: "2026-11-14T10:00:00.000Z",
  updatedAt: "2026-11-14T10:00:00.000Z",
};

describe("auth actions", () => {
  beforeEach(() => $auth.next(initialAuthState()));

  describe("loadCurrentUser", () => {
    it("loads the user into the store", async () => {
      vi.spyOn(authApiClient, "me").mockResolvedValue({ user, superAdmin: false, impersonator: null });
      await loadCurrentUser();
      expect($auth.getValue()).toMatchObject({ status: "authenticated", user, superAdmin: false, impersonator: null });
    });

    it("knows a super admin, and one viewing the app as someone else (#441)", async () => {
      const impersonator = { id: "6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e80", email: "root@example.com" };
      vi.spyOn(authApiClient, "me").mockResolvedValue({ user, superAdmin: false, impersonator });
      await loadCurrentUser();
      expect($auth.getValue()).toMatchObject({ user, superAdmin: false, impersonator });
    });

    it("signs out locally and sends the user to log in on a 401", async () => {
      vi.spyOn(authApiClient, "me").mockRejectedValue(new ApiError("Not signed in", 401, "unauthorized"));
      const navigate = vi.fn();
      await loadCurrentUser({ navigate, returnTo: "/dashboard" });
      expect($auth.getValue()).toMatchObject({ status: "anonymous", user: null, error: null });
      expect(navigate).toHaveBeenCalledWith("/login?next=%2Fdashboard");
    });

    it("keeps an error to show (with a retry) on other failures", async () => {
      vi.spyOn(authApiClient, "me").mockRejectedValue(new ApiError("x", 0, "network_error"));
      const navigate = vi.fn();
      await loadCurrentUser({ navigate });
      expect($auth.getValue().error).toMatch(/reach the server/);
      expect(navigate).not.toHaveBeenCalled();
    });
  });

  describe("logout", () => {
    it("clears the store and goes to /login even if the server call fails", async () => {
      $auth.getValue().user = user;
      vi.spyOn(authApiClient, "logout").mockRejectedValue(new ApiError("x", 0, "network_error"));
      const navigate = vi.fn();
      await logout({ navigate });
      expect($auth.getValue()).toMatchObject({ status: "anonymous", user: null });
      expect(navigate).toHaveBeenCalledWith("/login");
    });
  });

  describe("stopViewingAs (#441)", () => {
    it("ends the impersonation, then goes back to the Users page", async () => {
      const call = vi.spyOn(authApiClient, "stopImpersonating").mockResolvedValue({ ok: true });
      const navigate = vi.fn();
      await stopViewingAs({ navigate });
      expect(call).toHaveBeenCalledOnce();
      expect(navigate).toHaveBeenCalledWith("/admin/users");
    });

    it("stays put with a message when the server refuses", async () => {
      vi.spyOn(authApiClient, "stopImpersonating").mockRejectedValue(new ApiError("x", 0, "network_error"));
      const navigate = vi.fn();
      await stopViewingAs({ navigate });
      expect(navigate).not.toHaveBeenCalled();
      expect($auth.getValue()).toMatchObject({ leaving: false, error: expect.stringMatching(/reach the server/) });
    });
  });
});
