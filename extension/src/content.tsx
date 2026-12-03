import { createRoot } from "react-dom/client";
import { ExtApi, backgroundTransport } from "./api";
import type { ToggleMessage } from "./messages";
import { bootCommander, configureCommander, toggleVisible, type Storage } from "./store/actions";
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
  createRoot(container).render(<Overlay root={shadow} />);
  void bootCommander();

  chrome.runtime.onMessage.addListener((message) => {
    if ((message as Partial<ToggleMessage>)?.type === "toggle") void toggleVisible();
    return false;
  });
}

guardKeyboard();
if (document.body) mount();
else document.addEventListener("DOMContentLoaded", mount, { once: true });
