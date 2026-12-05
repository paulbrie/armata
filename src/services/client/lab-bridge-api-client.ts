import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import {
  BridgeOkResponseSchema,
  BridgeResponseSchema,
  CommandAnswerRequestSchema,
  CreateBridgeResponseSchema,
  NextCommandsResponseSchema,
  PageEventRequestSchema,
  type BridgeOkResponse,
  type BridgeResponse,
  type CommandAnswerRequest,
  type CreateBridgeResponse,
  type NextCommandsResponse,
  type PageEventRequest,
} from "@/schemas/api/lab-bridge";

/** The /lab tab's side of the bridge (#415): make a pairing, look for its agent's commands, answer them. */
export class LabBridgeApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/lab/bridges", fetcher, basePath);
  }

  create(): Promise<CreateBridgeResponse> {
    return this.post("", CreateBridgeResponseSchema);
  }

  status(id: string): Promise<BridgeResponse> {
    return this.get(`/${encodeURIComponent(id)}`, BridgeResponseSchema);
  }

  /** Waits up to `wait` seconds for a command (the pairing's state comes with them); `tab`: this page load. */
  next(id: string, wait: number, tab?: string): Promise<NextCommandsResponse> {
    const query = `wait=${wait}${tab ? `&tab=${encodeURIComponent(tab)}` : ""}`;
    return this.get(`/${encodeURIComponent(id)}/next?${query}`, NextCommandsResponseSchema);
  }

  answer(id: string, answer: CommandAnswerRequest): Promise<BridgeOkResponse> {
    return this.post(`/${encodeURIComponent(id)}/answers`, BridgeOkResponseSchema, CommandAnswerRequestSchema.parse(answer));
  }

  event(id: string, event: PageEventRequest): Promise<BridgeOkResponse> {
    return this.post(`/${encodeURIComponent(id)}/events`, BridgeOkResponseSchema, PageEventRequestSchema.parse(event));
  }

  close(id: string): Promise<BridgeOkResponse> {
    return this.delete(`/${encodeURIComponent(id)}`, BridgeOkResponseSchema);
  }
}

export const labBridgeApiClient = new LabBridgeApiClient();
