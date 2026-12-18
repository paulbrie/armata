import type { DecisionEntry, PublicAgent, PublicBattle } from "@/schemas/entities/agent";
import type { PublicDuel } from "@/schemas/entities/duel";

/** Agent, battle and decision fixtures for the store and client tests. */

export const agent = (overrides: Partial<PublicAgent> = {}): PublicAgent => ({
  id: "6f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f",
  name: "Claude",
  commander: "claude",
  model: "sonnet",
  decisionIntervalS: 15,
  networkId: null,
  liteNetworkId: null,
  generalInstructions: "",
  customDoctrine: false,
  enabled: true,
  status: "waiting",
  statusDetail: null,
  room: null,
  credentialHint: "cdef",
  lastSeenAt: null,
  createdAt: "2026-12-03T10:00:00.000Z",
  updatedAt: "2026-12-03T10:00:00.000Z",
  ...overrides,
});

export const battle = (id: string): PublicBattle => ({
  id,
  agentId: agent().id,
  room: "ABC123",
  battle: "b1",
  playerId: "red-1",
  side: "red",
  faction: "eastern",
  status: "running",
  result: null,
  scores: null,
  startedAt: "2026-12-03T10:00:00.000Z",
  endedAt: null,
});

export const decision = (id: number, battleId: string): DecisionEntry => ({
  id,
  battleId,
  tick: id * 10,
  commander: "claude",
  model: "claude-sonnet-5-5",
  plan: "",
  rationale: `decision ${id}`,
  explanation: "",
  hasPayload: false,
  outcomes: [],
  instructions: [],
  generalInstructions: "",
  snapshot: null,
  error: null,
  durationMs: 1000,
  createdAt: "2026-12-03T10:00:00.000Z",
});

export const duel = (overrides: Partial<PublicDuel> = {}): PublicDuel => ({
  id: "21111111-1111-4111-8111-111111111111",
  status: "queued",
  blue: { agentId: agent().id, name: "Claude", battleId: null },
  red: { agentId: "7f1c2b3a-6a4e-4a8e-9d3b-0b2a4c5d6e7f", name: "Scripted", battleId: null },
  room: null,
  battle: null,
  mapSize: null,
  detail: null,
  winner: null,
  createdAt: "2026-12-10T10:00:00.000Z",
  startedAt: null,
  finishedAt: null,
  ...overrides,
});
