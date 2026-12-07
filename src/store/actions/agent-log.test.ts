import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { $agentLog, initialAgentLogState } from "@/store/subjects";
import { AGENT_LOG_POLL_MS, openAgentLog, refreshAgentLog, stopAgentLog } from "@/store/actions/agent-log";
import { MAX_AGENT_LOG_LINES } from "@/store/handlers/agent-log";
import { agentsApiClient } from "@/services/client/agents-api-client";
import { ApiError } from "@/services/client/base-api-client";
import { agent } from "@/test/agents";
import type { AgentLogLine } from "@/schemas/entities/agent";

const ID = agent().id;
const line = (id: number, msg = `line ${id}`): AgentLogLine => ({ id, level: "info", msg, data: {}, createdAt: "2026-12-07T19:00:00.000Z" });

describe("agent log actions (#448)", () => {
  beforeEach(() => $agentLog.next(initialAgentLogState()));
  afterEach(() => {
    stopAgentLog();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("opens the page with the latest lines, then polls for what came after", async () => {
    vi.useFakeTimers();
    const logs = vi
      .spyOn(agentsApiClient, "logs")
      .mockResolvedValueOnce({ agent: agent({ status: "playing" }), lines: [line(1), line(2)] })
      .mockResolvedValueOnce({ agent: agent({ status: "playing" }), lines: [line(3)] });
    await openAgentLog(ID);
    expect(logs).toHaveBeenLastCalledWith(ID, null);
    expect($agentLog.getValue()).toMatchObject({ agentId: ID, status: "ready", agent: { status: "playing" }, lines: [{ id: 1 }, { id: 2 }] });

    await vi.advanceTimersByTimeAsync(AGENT_LOG_POLL_MS);
    expect(logs).toHaveBeenLastCalledWith(ID, 2);
    expect($agentLog.getValue().lines.map((l) => l.id)).toEqual([1, 2, 3]);

    stopAgentLog();
    await vi.advanceTimersByTimeAsync(AGENT_LOG_POLL_MS * 3);
    expect(logs).toHaveBeenCalledTimes(2);
  });

  it("keeps the latest lines only, and never a line twice", async () => {
    $agentLog.next({ ...initialAgentLogState(), agentId: ID, lines: Array.from({ length: MAX_AGENT_LOG_LINES }, (_, k) => line(k + 1)) });
    vi.spyOn(agentsApiClient, "logs").mockResolvedValue({ agent: agent(), lines: [line(MAX_AGENT_LOG_LINES), line(MAX_AGENT_LOG_LINES + 1)] });
    await refreshAgentLog();
    const ids = $agentLog.getValue().lines.map((l) => l.id);
    expect(ids).toHaveLength(MAX_AGENT_LOG_LINES);
    expect(ids.at(0)).toBe(2);
    expect(ids.at(-1)).toBe(MAX_AGENT_LOG_LINES + 1);
  });

  it("drops an answer for another agent (the page moved on)", async () => {
    $agentLog.next({ ...initialAgentLogState(), agentId: "11111111-1111-4111-8111-111111111111" });
    vi.spyOn(agentsApiClient, "logs").mockResolvedValue({ agent: agent(), lines: [line(1)] });
    await refreshAgentLog();
    expect($agentLog.getValue().lines).toEqual([]);
  });

  it("sends an expired session to sign in, back to this page; stops on an agent that isn't there", async () => {
    vi.useFakeTimers();
    const navigate = vi.fn();
    const logs = vi.spyOn(agentsApiClient, "logs").mockRejectedValue(new ApiError("Sign in", 401, "unauthorized"));
    await openAgentLog(ID, { navigate });
    expect(navigate).toHaveBeenCalledWith(`/login?next=${encodeURIComponent(`/agents/${ID}`)}`);
    await vi.advanceTimersByTimeAsync(AGENT_LOG_POLL_MS * 2);
    expect(logs).toHaveBeenCalledTimes(1);

    logs.mockReset().mockRejectedValue(new ApiError("Agent not found", 404, "not_found"));
    await openAgentLog(ID);
    expect($agentLog.getValue()).toMatchObject({ status: "error", error: "Agent not found" });
    await vi.advanceTimersByTimeAsync(AGENT_LOG_POLL_MS * 2);
    expect(logs).toHaveBeenCalledTimes(1);
  });

  it("keeps polling through a passing error, and shows it", async () => {
    vi.spyOn(agentsApiClient, "logs").mockRejectedValue(new ApiError("Boom", 500, "internal_error"));
    $agentLog.next({ ...initialAgentLogState(), agentId: ID });
    await refreshAgentLog();
    expect($agentLog.getValue()).toMatchObject({ status: "error", error: "Something went wrong. Try again." });
  });
});
