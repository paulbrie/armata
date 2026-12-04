import { isApiRequest, TOKEN_KEY, type ApiMethod, type ApiResponseMessage } from "./messages";

/**
 * The service worker: makes the panel's /api/ext calls. A content script's own fetch would be cross-origin
 * from the game's page; the extension's host permission for the app lets this one through. It reads the
 * token from the extension's storage (the game's page can't) and sends it as a bearer token, no cookies.
 */

async function call(method: ApiMethod, path: string, body: unknown): Promise<ApiResponseMessage> {
  const { [TOKEN_KEY]: token } = await chrome.storage.local.get(TOKEN_KEY);
  const headers: Record<string, string> = { accept: "application/json" };
  if (typeof token === "string") headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  let response: Response;
  try {
    response = await fetch(`${__APP_URL__}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "omit",
      cache: "no-store",
    });
  } catch (error) {
    return { ok: false, status: 0, data: null, networkError: error instanceof Error ? error.message : String(error) };
  }
  const data: unknown = await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, data };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // only our own content scripts talk to us (messages from web pages never arrive here without externally_connectable)
  if (sender.id !== chrome.runtime.id || !isApiRequest(message)) return false;
  void call(message.method, message.path, message.body).then(sendResponse);
  return true;
});

chrome.action.onClicked.addListener((tab) => {
  if (tab.id !== undefined) void chrome.tabs.sendMessage(tab.id, { type: "toggle" }).catch(() => {});
});
