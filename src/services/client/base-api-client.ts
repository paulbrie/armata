import type { z } from "zod";
import { CSRF_COOKIE, CSRF_HEADER } from "@/lib/auth/constants";
import { withBasePath } from "@/lib/base-path";
import { ApiErrorBodySchema, type ApiIssue } from "@/schemas/api/common";
import { trackApiCall } from "@/services/client/api-call-events";

/** Every failure a client call can throw: HTTP errors (the server's code/message), network (status 0), bad responses. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly issues: ApiIssue[] = [],
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function readCookie(name: string, cookieString: string | undefined): string | undefined {
  if (!cookieString) return undefined;
  for (const part of cookieString.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

export type Fetcher = (input: string, init: RequestInit) => Promise<Response>;
type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * Base of every src/services/client/*-api-client.ts: prefixes the app base path and the client's own
 * resource path, sends the CSRF header on mutating calls, parses responses with the shared Zod schema
 * and turns failures into ApiError. Every call is reported to the API console (api-call-events.ts), unless the
 * client says `untracked` (the admin terminal's keys and output: secrets pass there, and a call each key).
 */
export abstract class BaseApiClient {
  protected constructor(
    private readonly resourcePath: string,
    private readonly fetcher: Fetcher = (input, init) => fetch(input, init),
    private readonly basePath?: string,
    private readonly options: { untracked?: boolean } = {},
  ) {}

  protected get<S extends z.ZodType>(path: string, schema: S): Promise<z.output<S>> {
    return this.request("GET", path, schema);
  }

  protected post<S extends z.ZodType>(path: string, schema: S, body?: unknown): Promise<z.output<S>> {
    return this.request("POST", path, schema, body);
  }

  protected put<S extends z.ZodType>(path: string, schema: S, body?: unknown): Promise<z.output<S>> {
    return this.request("PUT", path, schema, body);
  }

  protected patch<S extends z.ZodType>(path: string, schema: S, body?: unknown): Promise<z.output<S>> {
    return this.request("PATCH", path, schema, body);
  }

  protected delete<S extends z.ZodType>(path: string, schema: S): Promise<z.output<S>> {
    return this.request("DELETE", path, schema);
  }

  private async request<S extends z.ZodType>(method: Method, path: string, schema: S, body?: unknown): Promise<z.output<S>> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (method !== "GET") {
      const token = readCookie(CSRF_COOKIE, typeof document === "undefined" ? undefined : document.cookie);
      if (token) headers[CSRF_HEADER] = token;
    }

    const url = withBasePath(`${this.resourcePath}${path}`, this.basePath);
    const finished = this.options.untracked ? () => {} : trackApiCall(method, url, body);
    let response: Response;
    try {
      response = await this.fetcher(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: "same-origin",
        cache: "no-store",
      });
    } catch (error) {
      const failure = new ApiError(error instanceof Error ? error.message : "Network error", 0, "network_error");
      finished({ status: 0, ok: false, error: { code: failure.code, message: failure.message } });
      throw failure;
    }

    const payload: unknown = await response.json().catch(() => undefined);
    const fail = (failure: ApiError): ApiError => {
      finished({
        status: response.status,
        ok: false,
        responseBody: payload,
        error: { code: failure.code, message: failure.message },
      });
      return failure;
    };
    if (!response.ok) {
      const parsed = ApiErrorBodySchema.safeParse(payload);
      if (parsed.success) {
        const { code, message, issues } = parsed.data.error;
        throw fail(new ApiError(message, response.status, code, issues));
      }
      throw fail(new ApiError(`Request failed (${response.status})`, response.status, "http_error"));
    }

    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw fail(new ApiError("Unexpected response from the server", response.status, "invalid_response"));
    }
    finished({ status: response.status, ok: true, responseBody: payload });
    return parsed.data;
  }
}
