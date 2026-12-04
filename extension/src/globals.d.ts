/**
 * Build-time constants (scripts/build-extension.mjs defines them) and the few Chrome extension APIs the
 * extension uses, typed by hand rather than pulling in @types/chrome for a handful of calls.
 */

/** The app's API origin + base path, e.g. "https://example.com/projects/armata" */
declare const __APP_URL__: string;
/** "closed" in the shipped build (the page can't read the panel); "open" in the test build, for Playwright */
declare const __SHADOW_MODE__: "open" | "closed";
/** the game's origins, where the panel lives (["https://www.armata.game", "https://armata.game"]) */
declare const __GAME_ORIGINS__: string[];
/** the Playwright build (npm run extension:build -- --test) */
declare const __TEST_BUILD__: boolean;
/** the game's home page: the icon opens it from a page without the game */
declare const __GAME_URL__: string;

declare namespace chrome {
  namespace runtime {
    interface MessageSender {
      tab?: { id?: number };
      id?: string;
    }
    function sendMessage<T = unknown>(message: unknown): Promise<T>;
    const onMessage: {
      addListener(callback: (message: unknown, sender: MessageSender, sendResponse: (response: unknown) => void) => boolean | void): void;
    };
    const id: string;
  }
  namespace storage {
    interface StorageArea {
      get(keys: string | string[] | null): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(keys: string | string[]): Promise<void>;
    }
    const local: StorageArea;
  }
  namespace action {
    const onClicked: { addListener(callback: (tab: { id?: number; url?: string }) => void): void };
  }
  namespace tabs {
    function sendMessage(tabId: number, message: unknown): Promise<unknown>;
    function create(properties: { url: string }): Promise<unknown>;
  }
  namespace scripting {
    function executeScript(injection: { target: { tabId: number; allFrames?: boolean }; files: string[] }): Promise<unknown[]>;
  }
}
