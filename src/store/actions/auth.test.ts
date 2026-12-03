import { beforeEach, describe, expect, it, vi } from "vitest";
import { $auth, initialAuthState } from "@/store/subjects";
import { clearAuthError, loadCurrentUser, login, logout } from "@/store/actions/auth";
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

  describe("login", () => {
    it("stores the user and navigates to a safe `next`", async () => {
      vi.spyOn(authApiClient, "login").mockResolvedValue({ user });
      const navigate = vi.fn();
      await expect(login({ email: "ana@example.com", password: "pw" }, { navigate, next: "/dashboard?x=1" })).resolves.toBe(true);
      expect($auth.getValue()).toMatchObject({ status: "authenticated", user, submitting: false });
      expect(navigate).toHaveBeenCalledWith("/dashboard?x=1");
    });

    it("never navigates off-site", async () => {
      vi.spyOn(authApiClient, "login").mockResolvedValue({ user });
      const navigate = vi.fn();
      await login({ email: "ana@example.com", password: "pw" }, { navigate, next: "//evil.com" });
      expect(navigate).toHaveBeenCalledWith("/dashboard");
    });

    it("keeps the user on the form with a message when it fails", async () => {
      vi.spyOn(authApiClient, "login").mockRejectedValue(new ApiError("Invalid email or password", 401, "unauthorized"));
      const navigate = vi.fn();
      await expect(login({ email: "ana@example.com", password: "bad" }, { navigate })).resolves.toBe(false);
      expect($auth.getValue()).toMatchObject({ submitting: false, error: "Invalid email or password", user: null });
      expect(navigate).not.toHaveBeenCalled();
      clearAuthError();
      expect($auth.getValue().error).toBeNull();
    });

    it("ignores a second submit while one is in flight", async () => {
      let resolve: (value: { user: PublicUser }) => void = () => {};
      const spy = vi.spyOn(authApiClient, "login").mockReturnValue(new Promise((r) => (resolve = r)));
      const first = login({ email: "ana@example.com", password: "pw" }, { navigate: vi.fn() });
      await expect(login({ email: "ana@example.com", password: "pw" }, { navigate: vi.fn() })).resolves.toBe(false);
      resolve({ user });
      await first;
      expect(spy).toHaveBeenCalledTimes(1);
    });
  });

  describe("loadCurrentUser", () => {
    it("loads the user into the store", async () => {
      vi.spyOn(authApiClient, "me").mockResolvedValue({ user });
      await loadCurrentUser();
      expect($auth.getValue()).toMatchObject({ status: "authenticated", user });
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
});
