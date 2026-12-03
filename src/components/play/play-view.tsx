"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { useDeepSubject } from "subjecto/react";
import { cn } from "@/lib/utils";
import { $play } from "@/store/subjects";
import { setDrawerOpen, showGamePage, startPlay, stopFeed } from "@/store/actions/play";
import type { GamePage } from "@/store/types";
import { DecisionDrawer } from "@/components/play/decision-drawer";

const PAGES: { page: GamePage; label: string; path: string }[] = [
  { page: "home", label: "Game", path: "/" },
  { page: "developer", label: "Developer (Your AIs)", path: "/developer" },
];

/**
 * Armata (the real game, cross-origin) in an iframe, and the selected AI's decisions beside it. The page
 * itself never talks to the game: the agent worker plays the seat, and the feed comes from our API.
 */
export function PlayView({ siteUrl }: { siteUrl: string }) {
  const router = useRouter();
  const [gamePage] = useDeepSubject($play, "gamePage");
  const site = siteUrl.replace(/\/+$/, "");
  const current = PAGES.find((entry) => entry.page === gamePage) ?? PAGES[0]!;

  useEffect(() => {
    // the side panel starts open on wide screens; the mobile sheet starts closed (it would cover the game)
    setDrawerOpen(window.matchMedia("(min-width: 768px)").matches);
    void startPlay({ navigate: (href) => router.replace(href) });
    return () => stopFeed();
  }, [router]);

  return (
    <div className="flex h-[calc(100dvh-3rem-1px-var(--api-console-height,0px))] min-h-0 flex-col md:h-[calc(100dvh-3.5rem-1px-var(--api-console-height,0px))] md:flex-row">
      <section aria-label="Armata" className="flex min-h-0 min-w-0 flex-1 flex-col">
        <nav aria-label="Game pages" className="flex h-10 shrink-0 items-center gap-1 border-b px-2 text-sm">
          {PAGES.map((entry) => (
            <button
              key={entry.page}
              type="button"
              aria-current={entry.page === gamePage ? "page" : undefined}
              onClick={() => showGamePage(entry.page)}
              className={cn(
                "rounded-md px-2 py-1",
                entry.page === gamePage ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted/60",
              )}
            >
              {entry.label}
            </button>
          ))}
          <a
            href={`${site}${current.path}`}
            target="_blank"
            rel="noopener noreferrer"
            className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-muted-foreground hover:bg-muted/60"
          >
            Open in a tab
            <ExternalLink aria-hidden className="size-3.5" />
          </a>
        </nav>
        <iframe
          key={current.page}
          src={`${site}${current.path}`}
          title="Armata"
          // the game: fullscreen, its Copy buttons (credentials), sound; no sandbox: it needs scripts, storage and WebAssembly
          allow="fullscreen; clipboard-write; autoplay; gamepad"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          className="min-h-0 w-full flex-1 border-0 bg-[#15171c]"
          data-testid="game-frame"
        />
      </section>
      <DecisionDrawer variant="desktop" className="hidden md:flex" />
      <DecisionDrawer variant="mobile" className="md:hidden" />
    </div>
  );
}
