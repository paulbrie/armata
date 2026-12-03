/**
 * Build-time constants (scripts/build-extension.mjs defines them) and the few Chrome extension APIs the
 * extension uses, typed by hand rather than pulling in @types/chrome for a handful of calls.
 */

/** The app's API origin + base path, e.g. "https://example.com/projects/armata" */
declare const __APP_URL__: string;
/** "closed" in the shipped build (the page can't read the panel); "open" in the test build, for Playwright */
declare const __SHADOW_MODE__: "open" | "closed";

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
    const onClicked: { addListener(callback: (tab: { id?: number }) => void): void };
  }
  namespace tabs {
    function sendMessage(tabId: number, message: unknown): Promise<unknown>;
  }
}
