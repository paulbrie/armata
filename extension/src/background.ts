import { isApiRequest, TOKEN_KEY, type ApiMethod, type ApiResponseMessage, type ToggleMessage } from "./messages";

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

/** Asks the tab's panel; true when a live one answered. */
async function tell(tabId: number, type: ToggleMessage["type"]): Promise<boolean> {
  const message: ToggleMessage = { type };
  return chrome.tabs.sendMessage(tabId, message).then(
    (answer) => typeof answer === "object" && answer !== null && (answer as { ok?: unknown }).ok === true,
    () => false,
  );
}

/**
 * The toolbar icon: shows or hides the panel. A tab opened before the extension was installed, updated or
 * reloaded has no live panel (Chrome doesn't put content scripts into tabs already open, and an old one is
 * cut off): the panel is put in then and shown. A page without the game gets the game in a new tab.
 */
async function onIconClicked(tab: { id?: number }): Promise<void> {
  const tabId = tab.id;
  if (tabId === undefined) return;
  if (await tell(tabId, "toggle")) return;
  try {
    // every frame: the game may be in /play's iframe; the script mounts only on the game's own origin
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ["content.js"] });
    if (await tell(tabId, "show")) return;
  } catch {
    // a page the extension may not script (another site, chrome://): no game here
  }
  await chrome.tabs.create({ url: __GAME_URL__ });
}

chrome.action.onClicked.addListener((tab) => void onIconClicked(tab));

// Playwright can't click the toolbar: the test build lets it call the same handler
if (__TEST_BUILD__) (globalThis as { armataIconClicked?: typeof onIconClicked }).armataIconClicked = onIconClicked;
