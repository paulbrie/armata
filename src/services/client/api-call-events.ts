/**
 * What BaseApiClient reports about every call, for the API console (src/components/layout/api-console.tsx).
 * Browser only: on the server nothing is recorded, as module state there is shared across requests.
 * Bodies arrive already masked (passwords, tokens, secrets…) and truncated, as display strings.
 * Calls made before anyone listens (the first page's own loads) are kept, up to a limit, and replayed to the
 * first listener.
 */

export interface ApiCallStarted {
  type: "start";
  id: string;
  method: string;
  url: string;
  /** epoch ms */
  startedAt: number;
  requestBody: string | null;
}

export interface ApiCallFinished {
  type: "end";
  id: string;
  /** HTTP status; 0 when the request never got an answer */
  status: number;
  ok: boolean;
  durationMs: number;
  responseBody: string | null;
  error: { code: string; message: string } | null;
}

export type ApiCallEvent = ApiCallStarted | ApiCallFinished;
export type ApiCallListener = (event: ApiCallEvent) => void;

const MAX_BACKLOG = 400;
export const MAX_BODY_CHARS = 20_000;
export const MASK = "••••";
const SECRET_KEY = /pass(word|phrase)?|secret|token|authorization|cookie|api[-_]?key|credential|private[-_]?key/i;

const listeners = new Set<ApiCallListener>();
const backlog: ApiCallEvent[] = [];
let sequence = 0;

const inBrowser = (): boolean => typeof window !== "undefined";

export function onApiCall(listener: ApiCallListener): () => void {
  listeners.add(listener);
  for (const event of backlog.splice(0)) listener(event);
  return () => {
    listeners.delete(listener);
  };
}

function emit(event: ApiCallEvent): void {
  if (listeners.size === 0) {
    backlog.push(event);
    if (backlog.length > MAX_BACKLOG) backlog.shift();
    return;
  }
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // the console must never break the call it observes
    }
  }
}

/** A copy with the values of secret-looking keys replaced by MASK, at any depth. */
export function maskSecrets(value: unknown, depth = 0): unknown {
  if (depth > 20 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item) => maskSecrets(item, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, SECRET_KEY.test(key) ? MASK : maskSecrets(item, depth + 1)]),
  );
}

/** Masked, pretty-printed JSON, cut at MAX_BODY_CHARS; null when there is no body. */
export function formatBody(value: unknown): string | null {
  if (value === undefined) return null;
  let text: string;
  try {
    text = JSON.stringify(maskSecrets(value), null, 2) ?? String(value);
  } catch {
    text = String(value);
  }
  return text.length > MAX_BODY_CHARS ? `${text.slice(0, MAX_BODY_CHARS)}\n… (truncated)` : text;
}

export interface ApiCallOutcome {
  status: number;
  ok: boolean;
  /** the parsed JSON payload, as received */
  responseBody?: unknown;
  error?: { code: string; message: string };
}

/** Reports a call's start; returns the function that reports its end (call it once). No-op outside the browser. */
export function trackApiCall(method: string, url: string, body: unknown): (outcome: ApiCallOutcome) => void {
  if (!inBrowser()) return () => {};
  const id = `call-${++sequence}`;
  const started = performance.now();
  emit({ type: "start", id, method, url, startedAt: Date.now(), requestBody: formatBody(body) });
  let done = false;
  return (outcome) => {
    if (done) return;
    done = true;
    emit({
      type: "end",
      id,
      status: outcome.status,
      ok: outcome.ok,
      durationMs: Math.round(performance.now() - started),
      responseBody: formatBody(outcome.responseBody),
      error: outcome.error ?? null,
    });
  };
}

/** Tests only: forget listeners and the backlog. */
export function resetApiCallEvents(): void {
  listeners.clear();
  backlog.length = 0;
}
