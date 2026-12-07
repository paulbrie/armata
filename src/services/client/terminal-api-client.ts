import { BaseApiClient, type Fetcher } from "@/services/client/base-api-client";
import { OkResponseSchema, type OkResponse } from "@/schemas/api/common";
import {
  OpenTerminalRequestSchema,
  OpenTerminalResponseSchema,
  ResizeTerminalRequestSchema,
  TerminalInputRequestSchema,
  TerminalOutputResponseSchema,
  TerminalsResponseSchema,
  type OpenTerminalRequest,
  type OpenTerminalResponse,
  type ResizeTerminalRequest,
  type TerminalOutputResponse,
  type TerminalsResponse,
} from "@/schemas/api/terminal";

/** The admins' web terminal (#428). Untracked: the keys typed (secrets too) stay out of the API console. */
export class TerminalApiClient extends BaseApiClient {
  constructor(fetcher?: Fetcher, basePath?: string) {
    super("/api/admin/terminal", fetcher, basePath, { untracked: true });
  }

  list(): Promise<TerminalsResponse> {
    return this.get("", TerminalsResponseSchema);
  }

  open(size: OpenTerminalRequest): Promise<OpenTerminalResponse> {
    return this.post("", OpenTerminalResponseSchema, OpenTerminalRequestSchema.parse(size));
  }

  /** Waits (up to ~25 s) for what the shell writes after `after`. */
  output(id: string, after: number): Promise<TerminalOutputResponse> {
    return this.get(`/${encodeURIComponent(id)}/output?after=${after}`, TerminalOutputResponseSchema);
  }

  input(id: string, data: string): Promise<OkResponse> {
    return this.post(`/${encodeURIComponent(id)}/input`, OkResponseSchema, TerminalInputRequestSchema.parse({ data }));
  }

  resize(id: string, size: ResizeTerminalRequest): Promise<OkResponse> {
    return this.post(`/${encodeURIComponent(id)}/resize`, OkResponseSchema, ResizeTerminalRequestSchema.parse(size));
  }

  close(id: string): Promise<OkResponse> {
    return this.delete(`/${encodeURIComponent(id)}`, OkResponseSchema);
  }
}

export const terminalApiClient = new TerminalApiClient();
