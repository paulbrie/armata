import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { $play, initialPlayState } from "@/store/subjects";
import { closeDecisionPayload, showDecisionPayload } from "@/store/actions/play";
import { handleAgentSelected } from "@/store/handlers/agents";
import { agentsApiClient } from "@/services/client/agents-api-client";
import { ApiError } from "@/services/client/base-api-client";
import { agent } from "@/test/agents";

const ID = agent().id;
const payload = { model: "sonnet", system: "BRIEF", message: "Battle time 12 s" };

describe("a decision's payload: what its commander was sent (#454)", () => {
  beforeEach(() => $play.next({ ...initialPlayState(), agentId: ID }));
  afterEach(() => vi.restoreAllMocks());

  it("loads it on demand for the selected agent, and closes", async () => {
    const get = vi.spyOn(agentsApiClient, "decisionPayload").mockResolvedValue({ payload });
    const pending = showDecisionPayload(42);
    expect($play.getValue().payload).toEqual({ decisionId: 42, status: "loading", data: null, error: null });
    await pending;
    expect(get).toHaveBeenCalledWith(ID, 42);
    expect($play.getValue().payload).toEqual({ decisionId: 42, status: "ready", data: payload, error: null });
    closeDecisionPayload();
    expect($play.getValue().payload).toBeNull();
  });

  it("says when nothing was kept, or why it can't be read", async () => {
    vi.spyOn(agentsApiClient, "decisionPayload").mockResolvedValueOnce({ payload: null }).mockRejectedValueOnce(new ApiError("Decision not found", 404, "not_found"));
    await showDecisionPayload(1);
    expect($play.getValue().payload).toMatchObject({ status: "ready", data: null });
    await showDecisionPayload(2);
    expect($play.getValue().payload).toMatchObject({ decisionId: 2, status: "error", error: "Decision not found" });
  });

  it("drops a late answer for one no longer open; another agent closes it", async () => {
    let answer: (value: { payload: typeof payload }) => void = () => {};
    vi.spyOn(agentsApiClient, "decisionPayload")
      .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
      .mockResolvedValueOnce({ payload: { ...payload, message: "second" } });
    const first = showDecisionPayload(1);
    await showDecisionPayload(2);
    answer({ payload });
    await first;
    expect($play.getValue().payload).toMatchObject({ decisionId: 2, data: { message: "second" } });

    handleAgentSelected("11111111-1111-4111-8111-111111111111");
    expect($play.getValue().payload).toBeNull();
  });
});
