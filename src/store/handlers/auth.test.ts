import { beforeEach, describe, expect, it } from "vitest";
import { $auth, initialAuthState } from "@/store/subjects";
import {
  authErrorMessage,
  handleAuthFailed,
  handleLoginStarted,
  handleSessionLoading,
  handleSignedIn,
  handleSignedOut,
} from "@/store/handlers/auth";
import { ApiError } from "@/services/client/base-api-client";
import type { PublicUser } from "@/schemas/entities/user";

const user: PublicUser = {
  id: "6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f",
  email: "ana@example.com",
  role: "user",
  createdAt: "2026-11-14T10:00:00.000Z",
  updatedAt: "2026-11-14T10:00:00.000Z",
};

describe("auth handlers", () => {
  beforeEach(() => $auth.next(initialAuthState()));

  it("moves through loading → authenticated → anonymous", () => {
    handleSessionLoading();
    expect($auth.getValue().status).toBe("loading");
    handleSignedIn(user);
    expect($auth.getValue()).toMatchObject({ status: "authenticated", user, error: null, submitting: false });
    handleSignedOut();
    expect($auth.getValue()).toMatchObject({ status: "anonymous", user: null });
  });

  it("applies a batch at once: each path notifies once, seeing the whole new state", () => {
    const statusSeen: string[] = [];
    const userWhenStatusChanged: unknown[] = [];
    const status = $auth.subscribe(
      "status",
      (value) => {
        statusSeen.push(String(value));
        userWhenStatusChanged.push($auth.getValue().user);
      },
      { skipInitialCall: true },
    );
    handleSignedIn(user);
    status.unsubscribe();
    expect(statusSeen).toEqual(["authenticated"]);
    expect(userWhenStatusChanged).toEqual([user]);
  });

  it("records a failure and stops submitting", () => {
    handleLoginStarted();
    expect($auth.getValue().submitting).toBe(true);
    handleAuthFailed(new ApiError("Invalid email or password", 401, "unauthorized"));
    expect($auth.getValue()).toMatchObject({ submitting: false, error: "Invalid email or password" });
    handleLoginStarted();
    expect($auth.getValue().error).toBeNull();
  });

  it("maps errors to messages", () => {
    expect(authErrorMessage(new ApiError("x", 0, "network_error"))).toMatch(/reach the server/);
    expect(authErrorMessage(new ApiError("x", 429, "rate_limited"))).toMatch(/Too many attempts/);
    expect(authErrorMessage(new ApiError("x", 403, "csrf_failed"))).toMatch(/Reload the page/);
    expect(authErrorMessage(new ApiError("Bad", 400, "validation_error"))).toBe("Bad");
    expect(authErrorMessage(new ApiError("boom", 500, "internal_error"))).toBe("Something went wrong. Try again.");
    expect(authErrorMessage(new Error("?"))).toBe("Something went wrong. Try again.");
  });
});
