/** What the content script (the panel) and the background service worker say to each other. */

export type ApiMethod = "GET" | "POST" | "PUT";

/** Panel → background: an /api/ext call (the background adds the token; only it may reach the app's origin). */
export interface ApiRequestMessage {
  type: "api";
  method: ApiMethod;
  /** under /api/ext/, with its query */
  path: string;
  body?: unknown;
}

/** Background → panel: the call's outcome (JSON parsed, not validated: the panel validates with the schemas). */
export type ApiResponseMessage =
  | { ok: true; status: number; data: unknown }
  | { ok: false; status: number; data: unknown; networkError?: string };

/** Background → panel: the toolbar icon was clicked. */
export interface ToggleMessage {
  type: "toggle";
}

export const TOKEN_KEY = "token";

export function isApiRequest(message: unknown): message is ApiRequestMessage {
  if (typeof message !== "object" || message === null) return false;
  const candidate = message as Partial<ApiRequestMessage>;
  return (
    candidate.type === "api" &&
    (candidate.method === "GET" || candidate.method === "POST" || candidate.method === "PUT") &&
    typeof candidate.path === "string" &&
    /^\/api\/ext\/[A-Za-z0-9/_\-?=&.%]*$/.test(candidate.path) &&
    !candidate.path.includes("..")
  );
}
