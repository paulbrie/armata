"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PictureInPicture2 } from "lucide-react";
import { Button } from "@/components/ui/button";

type DocumentPip = { window: Window | null; requestWindow(options: { width: number; height: number }): Promise<Window> };

/** Chrome's Document Picture-in-Picture (a window that stays on top), where the browser has it. */
export const documentPip = (): DocumentPip | null =>
  typeof window !== "undefined" && "documentPictureInPicture" in window
    ? (window as unknown as { documentPictureInPicture: DocumentPip }).documentPictureInPicture
    : null;

/**
 * The page's styles copied into a pop-out window, its own document; stylesheet links made absolute. A popup gets a
 * viewport too (a phone opens it as a tab: laid out at its width, not 980 px); a Document Picture-in-Picture window
 * never does: with one, Chrome on a Mac showed the card magnified, its text about four times its size (#871); the
 * bridge's window, which never had one, was right.
 */
export function copyStyles(target: Document, { viewport = false }: { viewport?: boolean } = {}): void {
  if (viewport && !target.head.querySelector('meta[name="viewport"]')) {
    const viewport = target.createElement("meta");
    viewport.name = "viewport";
    viewport.content = "width=device-width, initial-scale=1";
    target.head.appendChild(viewport);
  }
  for (const node of document.head.querySelectorAll<HTMLStyleElement | HTMLLinkElement>('style, link[rel="stylesheet"]')) {
    const copy = node.cloneNode(true) as HTMLStyleElement | HTMLLinkElement;
    if (copy instanceof HTMLLinkElement) copy.href = (node as HTMLLinkElement).href;
    target.head.appendChild(copy);
  }
  target.documentElement.className = document.documentElement.className;
  target.body.className = "bg-background text-foreground";
}

const clamp = (value: number, min: number, max: number) => Math.round(Math.max(min, Math.min(value, max)));

interface PopOutState {
  title: string;
  /** The window the contents are in, popped out; null in the page. */
  target: Window | null;
  popOut: () => void;
  popIn: () => void;
}

const PopOutContext = createContext<PopOutState | null>(null);

/** The window a popped-out card is in (null in the page): what reads the clipboard, focus… uses its own. */
export const usePopOutWindow = (): Window | null => useContext(PopOutContext)?.target ?? null;

/**
 * A card that can leave the page for a window of its own (#866): Chrome's Document Picture-in-Picture, which stays on
 * top, when it is free (one per tab; the bridge may hold it), else a popup window, so several can be out at once. The
 * card keeps its state and its store (a portal), the page keeps a line where it was, and closing the window, or "Back
 * in the page", puts it back. Its header carries a `PopOutButton`.
 */
export function PopOut({ title, children }: { title: string; children: ReactNode }) {
  const [target, setTarget] = useState<Window | null>(null);
  const box = useRef<HTMLDivElement>(null);

  // the window closed (or this page ends): back in the page
  useEffect(() => {
    if (!target) return;
    const back = () => setTarget(null);
    target.addEventListener("pagehide", back);
    return () => target.removeEventListener("pagehide", back);
  }, [target]);
  useEffect(() => () => target?.close(), [target]);

  const popOut = useCallback(async () => {
    const rect = box.current?.firstElementChild?.getBoundingClientRect();
    const width = clamp((rect?.width ?? 480) + 24, 320, 960);
    const height = clamp((rect?.height ?? 420) + 24, 240, 900);
    const api = documentPip();
    let opened: Window | null = null;
    if (api && !api.window) opened = await api.requestWindow({ width, height }).catch(() => null);
    const pip = opened !== null;
    opened ??= window.open("", "", `popup,width=${width},height=${height}`);
    if (!opened) return; // a popup blocker
    copyStyles(opened.document, { viewport: !pip });
    opened.document.title = `Armata · ${title}`;
    setTarget(opened);
  }, [title]);

  const popIn = useCallback(() => {
    target?.close();
    setTarget(null);
  }, [target]);

  const state: PopOutState = { title, target, popOut: () => void popOut(), popIn };

  if (target) {
    return (
      <PopOutContext.Provider value={state}>
        <div
          role="status"
          data-testid="popped-out"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground"
        >
          <span>
            <span className="font-medium text-foreground">{title}</span> is in its own window.
          </span>
          <Button variant="outline" size="sm" onClick={popIn}>
            Back in the page
          </Button>
        </div>
        {createPortal(<div className="min-h-dvh p-3">{children}</div>, target.document.body)}
      </PopOutContext.Provider>
    );
  }
  return (
    <PopOutContext.Provider value={state}>
      <div ref={box} className="contents">
        {children}
      </div>
    </PopOutContext.Provider>
  );
}

/** The card's pop-out control (in its header): out in its own window, or back in the page. */
export function PopOutButton() {
  const state = useContext(PopOutContext);
  if (!state) return null;
  if (state.target)
    return (
      <Button variant="ghost" size="sm" onClick={state.popIn}>
        Back in the page
      </Button>
    );
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={`Pop ${state.title} out into its own window`}
      title="Pop out into its own window"
      onClick={state.popOut}
    >
      <PictureInPicture2 aria-hidden />
    </Button>
  );
}
