import type { z } from "zod";
import { AgentsResponseSchema } from "@/schemas/api/agents";
import {
  AgentMessageResponseSchema,
  ExtFeedResponseSchema,
  ExtAgentResponseSchema,
  ExtMeResponseSchema,
  SendAgentMessageRequestSchema,
  SetGeneralInstructionsRequestSchema,
  type AgentMessageResponse,
  type ExtAgentResponse,
  type ExtFeedResponse,
  type ExtMeResponse,
} from "@/schemas/api/extension";
import type { AgentsResponse } from "@/schemas/api/agents";
import { ApiErrorBodySchema } from "@/schemas/api/common";
import type { ApiMethod, ApiRequestMessage, ApiResponseMessage } from "./messages";
import type { GamePlace } from "./store/place";

/** A failed call: the server's code and message, or `network_error` (status 0), or `invalid_response`. */
export class ExtApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = "ExtApiError";
  }
}

/** How a request reaches the app: through the background worker in the extension, a stub in tests. */
export type Transport = (request: ApiRequestMessage) => Promise<ApiResponseMessage>;

export const backgroundTransport: Transport = (request) => chrome.runtime.sendMessage<ApiResponseMessage>(request);

/** The app's /api/ext routes, every answer parsed with the app's own schemas. */
export class ExtApi {
  constructor(private readonly transport: Transport) {}

  me(): Promise<ExtMeResponse> {
    return this.request("GET", "/api/ext/me", ExtMeResponseSchema);
  }

  /** The viewer's agents; with a place (#463), only those in that game (a room, a battle). */
  agents(place?: GamePlace | null): Promise<AgentsResponse> {
    const params = new URLSearchParams();
    if (place?.room) params.set("room", place.room);
    if (place?.battle) params.set("battle", place.battle);
    return this.request("GET", `/api/ext/agents${params.size ? `?${params}` : ""}`, AgentsResponseSchema);
  }

  feed(agentId: string, after: number | null, afterMessage: number | null): Promise<ExtFeedResponse> {
    const params = new URLSearchParams();
    if (after !== null) params.set("after", String(after));
    if (afterMessage !== null) params.set("afterMessage", String(afterMessage));
    const query = params.size ? `?${params}` : "";
    return this.request("GET", `/api/ext/agents/${encodeURIComponent(agentId)}/feed${query}`, ExtFeedResponseSchema);
  }

  send(agentId: string, body: string): Promise<AgentMessageResponse> {
    return this.request(
      "POST",
      `/api/ext/agents/${encodeURIComponent(agentId)}/messages`,
      AgentMessageResponseSchema,
      SendAgentMessageRequestSchema.parse({ body }),
    );
  }

  /** The agent's general instructions (every battle; "" clears them). */
  setGeneralInstructions(agentId: string, generalInstructions: string): Promise<ExtAgentResponse> {
    return this.request(
      "PUT",
      `/api/ext/agents/${encodeURIComponent(agentId)}/instructions`,
      ExtAgentResponseSchema,
      SetGeneralInstructionsRequestSchema.parse({ generalInstructions }),
    );
  }

  private async request<S extends z.ZodType>(method: ApiMethod, path: string, schema: S, body?: unknown): Promise<z.output<S>> {
    let answer: ApiResponseMessage;
    try {
      answer = await this.transport({ type: "api", method, path, body });
    } catch (error) {
      // the extension was reloaded or updated under this page
      throw new ExtApiError(`The extension restarted: reload the page (${error instanceof Error ? error.message : error})`, 0, "extension_reloaded");
    }
    if (!answer.ok) {
      if (answer.status === 0) throw new ExtApiError("Can't reach Armata agents. Check your connection.", 0, "network_error");
      const parsed = ApiErrorBodySchema.safeParse(answer.data);
      throw parsed.success
        ? new ExtApiError(parsed.data.error.issues?.[0]?.message ?? parsed.data.error.message, answer.status, parsed.data.error.code)
        : new ExtApiError(`The server answered ${answer.status}`, answer.status, "http_error");
    }
    const parsed = schema.safeParse(answer.data);
    if (!parsed.success) throw new ExtApiError("The server's answer doesn't read as expected: update the extension", answer.status, "invalid_response");
    return parsed.data;
  }
}
