import { beforeEach, describe, expect, it } from "vitest";
import { $agents, $play, initialAgentsState, initialPlayState } from "@/store/subjects";
import {
  agentsErrorMessage,
  handleAgentRemoved,
  handleAgentSaved,
  handleAgentSelected,
  handleAgentsLoaded,
  handleFeedLoaded,
  MAX_FEED_DECISIONS,
} from "@/store/handlers/agents";
import { ApiError } from "@/services/client/base-api-client";
import { agent, battle, decision } from "@/test/agents";

const B1 = "11111111-1111-4111-8111-111111111111";
const B2 = "22222222-2222-4222-8222-222222222222";

describe("agents handlers", () => {
  beforeEach(() => {
    $agents.next(initialAgentsState());
    $play.next(initialPlayState());
  });

  it("upserts and removes agents, keeping the feed's header in step", () => {
    handleAgentsLoaded([agent()]);
    handleAgentSelected(agent().id);
    handleAgentSaved(agent({ status: "playing" }));
    expect($agents.getValue().list).toHaveLength(1);
    expect($play.getValue().agent?.status).toBe("playing");
    handleAgentSaved(agent({ id: "7f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f", name: "Other" }));
    expect($agents.getValue().list.map((item) => item.name)).toEqual(["Claude", "Other"]);
    handleAgentRemoved(agent().id);
    expect($agents.getValue().list.map((item) => item.name)).toEqual(["Other"]);
  });

  it("selecting an agent clears the previous feed", () => {
    handleAgentsLoaded([agent()]);
    $play.getValue().decisions = [decision(1, B1)];
    handleAgentSelected(agent().id);
    expect($play.getValue()).toMatchObject({ agentId: agent().id, agent: { name: "Claude" }, decisions: [], feedStatus: "loading" });
  });

  it("appends new decisions of the same battle, replaces them for a new one, ignores another agent's", () => {
    handleAgentSelected(agent().id);
    handleFeedLoaded({ agent: agent(), battle: battle(B1), decisions: [decision(1, B1), decision(2, B1)] });
    handleFeedLoaded({ agent: agent(), battle: battle(B1), decisions: [decision(2, B1), decision(3, B1)] });
    expect($play.getValue().decisions.map((item) => item.id)).toEqual([1, 2, 3]);
    expect($play.getValue().feedStatus).toBe("ready");

    handleFeedLoaded({ agent: agent(), battle: battle(B2), decisions: [decision(9, B2)] });
    expect($play.getValue().decisions.map((item) => item.id)).toEqual([9]);

    handleFeedLoaded({ agent: agent({ id: "7f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f" }), battle: null, decisions: [] });
    expect($play.getValue().battle?.id).toBe(B2);
  });

  it("keeps at most MAX_FEED_DECISIONS, dropping the oldest", () => {
    handleAgentSelected(agent().id);
    const many = Array.from({ length: MAX_FEED_DECISIONS + 5 }, (_, index) => decision(index + 1, B1));
    handleFeedLoaded({ agent: agent(), battle: battle(B1), decisions: many.slice(0, 10) });
    handleFeedLoaded({ agent: agent(), battle: battle(B1), decisions: many.slice(10) });
    const ids = $play.getValue().decisions.map((item) => item.id);
    expect(ids).toHaveLength(MAX_FEED_DECISIONS);
    expect(ids[0]).toBe(6);
  });

  it("maps errors to messages", () => {
    expect(agentsErrorMessage(new ApiError("x", 0, "network_error"))).toMatch(/reach the server/);
    expect(agentsErrorMessage(new ApiError("Invalid input", 400, "validation_error", [{ path: "credential", message: "A credential is 32 hexadecimal digits" }]))).toBe(
      "A credential is 32 hexadecimal digits",
    );
    expect(agentsErrorMessage(new ApiError("This AI is already connected", 409, "conflict"))).toBe("This AI is already connected");
    expect(agentsErrorMessage(new ApiError("boom", 500, "internal_error"))).toBe("Something went wrong. Try again.");
  });
});
