import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import {
  AgentDoctrineResponseSchema,
  AgentFeedResponseSchema,
  AgentLogsResponseSchema,
  AgentResponseSchema,
  DecisionPayloadResponseSchema,
  AgentsResponseSchema,
  CreateAgentRequestSchema,
  CreateDuelRequestSchema,
  DuelResponseSchema,
  DuelsResponseSchema,
  OtherNetworksResponseSchema,
  SetAgentDoctrineRequestSchema,
  UpdateAgentRequestSchema,
  type AgentDoctrineResponse,
  type AgentFeedResponse,
  type AgentLogsResponse,
  type AgentResponse,
  type DecisionPayloadResponse,
  type AgentsResponse,
  type OtherNetworksResponse,
  type CreateAgentRequest,
  type CreateDuelRequest,
  type DuelResponse,
  type DuelsResponse,
  type UpdateAgentRequest, SeriesResponseSchema, type SeriesResponse} from "@/schemas/api/agents";
import { OkResponseSchema, type OkResponse } from "@/schemas/api/common";

export class AgentsApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/agents", fetcher, basePath);
  }

  list(): Promise<AgentsResponse> {
    return this.get("", AgentsResponseSchema);
  }

  /** #925: other players' networks the viewer's agents may play beyond those shown on /networks */
  otherNetworks(): Promise<OtherNetworksResponse> {
    return this.get("/networks", OtherNetworksResponseSchema);
  }

  create(input: CreateAgentRequest): Promise<AgentResponse> {
    return this.post("", AgentResponseSchema, CreateAgentRequestSchema.parse(input));
  }

  /** the person's agent duels, newest first */
  duels(): Promise<DuelsResponse> {
    return this.get("/duels", DuelsResponseSchema);
  }

  /** #945: stops one of the person's duel series */
  stopSeries(id: string): Promise<SeriesResponse> {
    return this.post(`/duels/series/${encodeURIComponent(id)}/stop`, SeriesResponseSchema, {});
  }

  /** asks the agent worker for a duel between two of the person's agents */
  createDuel(input: CreateDuelRequest): Promise<DuelResponse> {
    return this.post("/duels", DuelResponseSchema, CreateDuelRequestSchema.parse(input));
  }

  update(id: string, patch: UpdateAgentRequest): Promise<AgentResponse> {
    return this.patch(`/${encodeURIComponent(id)}`, AgentResponseSchema, UpdateAgentRequestSchema.parse(patch));
  }

  /** #442: the agent's own doctrine (null: the built-in one) */
  doctrine(id: string): Promise<AgentDoctrineResponse> {
    return this.get(`/${encodeURIComponent(id)}/doctrine`, AgentDoctrineResponseSchema);
  }

  /** #442: save it; null goes back to the built-in one */
  setDoctrine(id: string, doctrine: string | null): Promise<AgentResponse> {
    return this.put(`/${encodeURIComponent(id)}/doctrine`, AgentResponseSchema, SetAgentDoctrineRequestSchema.parse({ doctrine }));
  }

  remove(id: string): Promise<OkResponse> {
    return this.delete(`/${encodeURIComponent(id)}`, OkResponseSchema);
  }

  /** The agent's latest battle and its decisions after `after` (a decision id), or the last ones. */
  feed(id: string, after?: number | null): Promise<AgentFeedResponse> {
    const query = after == null ? "" : `?after=${after}`;
    return this.get(`/${encodeURIComponent(id)}/feed${query}`, AgentFeedResponseSchema);
  }

  /** #454: exactly what the commander was sent for one decision */
  decisionPayload(id: string, decisionId: number): Promise<DecisionPayloadResponse> {
    return this.get(`/${encodeURIComponent(id)}/decisions/${decisionId}/payload`, DecisionPayloadResponseSchema);
  }

  /** #448: the agent as it is now and its log lines (the latest, or those after `after`) */
  logs(id: string, after?: number | null): Promise<AgentLogsResponse> {
    const query = after == null ? "" : `?after=${after}`;
    return this.get(`/${encodeURIComponent(id)}/logs${query}`, AgentLogsResponseSchema);
  }
}

export const agentsApiClient = new AgentsApiClient();
