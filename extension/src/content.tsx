import { createRoot } from "react-dom/client";
import { ExtApi, backgroundTransport } from "./api";
import type { ToggleAnswer, ToggleMessage } from "./messages";
import { bootCommander, configureCommander, setPlace, showPanel, toggleVisible, type Storage } from "./store/actions";
import { parseGamePlace } from "./store/place";
import { $commander } from "./store/subjects";
import { Overlay } from "./overlay/panel";
import { guardKeyboard, shieldHost } from "./overlay/keyboard";
import { PANEL_CSS } from "./overlay/styles";

/**
 * The content script on armata.game (directly or in /play's iframe): the Commander panel over the game. Runs at document_start so its
 * keyboard guard comes before the game's listeners; mounts the panel once the page has a body. The panel
 * lives in a closed shadow root: the game's styles and scripts don't reach into it (the token typed there
 * included).
 */

const storage: Storage = {
  get: async (key) => (await chrome.storage.local.get(key))[key],
  set: (key, value) => chrome.storage.local.set({ [key]: value }),
  remove: (key) => chrome.storage.local.remove(key),
};

function mount(): void {
  // once per game: in the top page, or in a frame of another site (the game in /play's iframe), not in the
  // game's own inner frames
  const ancestors = Array.from(window.location.ancestorOrigins ?? []);
  if (ancestors.includes(window.location.origin)) return;
  // a panel left by the extension before it was updated or reloaded is cut off from it: this one replaces it
  for (const stale of document.querySelectorAll("armata-commander")) stale.remove();
  const host = document.createElement("armata-commander");
  const shadow = host.attachShadow({ mode: __SHADOW_MODE__ });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(PANEL_CSS);
  shadow.adoptedStyleSheets = [sheet];
  const container = document.createElement("div");
  shadow.append(container);
  document.documentElement.append(host);
  shieldHost(host);

  configureCommander({ api: new ExtApi(backgroundTransport), storage });
  // nothing changes the state before the panel has subscribed to it (see Overlay's onReady)
  let ready!: () => void;
  const mounted = new Promise<void>((resolve) => (ready = resolve));
  createRoot(container).render(<Overlay root={shadow} onReady={ready} />);
  void mounted.then(bootCommander);

  // #463: the game this tab shows (a room, a battle), read off the URL; the game navigates without reloading, so
  // the address is looked at again every second (a content script can't hear the page's own history calls)
  const watchPlace = () => void setPlace(parseGamePlace(window.location.pathname));
  void mounted.then(() => {
    watchPlace();
    window.addEventListener("popstate", watchPlace);
    setInterval(watchPlace, 1000);
  });

  // the toolbar icon: toggle (or show, when the icon just put the panel in); the answer says a live panel heard it
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    const type = (message as Partial<ToggleMessage>)?.type;
    if (type !== "toggle" && type !== "show") return false;
    const visible = type === "show" || !$commander.getValue().visible;
    void mounted.then(() => (type === "show" ? showPanel() : toggleVisible(visible)));
    const answer: ToggleAnswer = { ok: true, visible };
    sendResponse(answer);
    return false;
  });
}

// the game's own pages only (the icon may put this script into any frame of a tab)
if (__GAME_ORIGINS__.includes(window.location.origin)) {
  guardKeyboard();
  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount, { once: true });
}
