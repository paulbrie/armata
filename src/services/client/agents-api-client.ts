import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import {
  AgentFeedResponseSchema,
  AgentResponseSchema,
  AgentsResponseSchema,
  CreateAgentRequestSchema,
  UpdateAgentRequestSchema,
  type AgentFeedResponse,
  type AgentResponse,
  type AgentsResponse,
  type CreateAgentRequest,
  type UpdateAgentRequest,
} from "@/schemas/api/agents";
import { OkResponseSchema, type OkResponse } from "@/schemas/api/common";

export class AgentsApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/agents", fetcher, basePath);
  }

  list(): Promise<AgentsResponse> {
    return this.get("", AgentsResponseSchema);
  }

  create(input: CreateAgentRequest): Promise<AgentResponse> {
    return this.post("", AgentResponseSchema, CreateAgentRequestSchema.parse(input));
  }

  update(id: string, patch: UpdateAgentRequest): Promise<AgentResponse> {
    return this.patch(`/${encodeURIComponent(id)}`, AgentResponseSchema, UpdateAgentRequestSchema.parse(patch));
  }

  remove(id: string): Promise<OkResponse> {
    return this.delete(`/${encodeURIComponent(id)}`, OkResponseSchema);
  }

  /** The agent's latest battle and its decisions after `after` (a decision id), or the last ones. */
  feed(id: string, after?: number | null): Promise<AgentFeedResponse> {
    const query = after == null ? "" : `?after=${after}`;
    return this.get(`/${encodeURIComponent(id)}/feed${query}`, AgentFeedResponseSchema);
  }
}

export const agentsApiClient = new AgentsApiClient();
