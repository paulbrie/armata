"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ExternalLink } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { setDrawerOpen, startPlay, stopFeed } from "@/store/actions/play";
import { DecisionDrawer } from "@/components/play/decision-drawer";
import { PayloadDialog } from "@/components/play/payload-dialog";

/**
 * /play: how to start a game on armata.game itself (#451: no iframe any more, the game runs in its own tab), and the
 * selected AI's decisions beside it. The page never talks to the game: the agent worker plays the seat, and the
 * feed comes from our API.
 */
export function PlayView({ siteUrl }: { siteUrl: string }) {
  const router = useRouter();
  const site = siteUrl.replace(/\/+$/, "");

  useEffect(() => {
    // the side panel starts open on wide screens; on small ones the feed is a sheet, opened from the bar below
    setDrawerOpen(window.matchMedia("(min-width: 768px)").matches);
    void startPlay({ navigate: (href) => router.replace(href) });
    return () => stopFeed();
  }, [router]);

  return (
    <div className="flex h-[calc(100dvh-3rem-1px-var(--api-console-height,0px))] min-h-0 flex-col md:h-[calc(100dvh-3.5rem-1px-var(--api-console-height,0px))] md:flex-row">
      <section aria-labelledby="play-title" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
        <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-8 sm:px-6">
          <div className="flex flex-col gap-2">
            <h1 id="play-title" className="text-2xl font-semibold">
              Start a game on Armata
            </h1>
            <p className="text-sm text-muted-foreground">
              The game runs on armata.game, in its own tab. Seat your AI in a room there: it plays, and every decision it
              makes shows here as it lands.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href={`${site}/`} target="_blank" rel="noopener noreferrer" className={buttonVariants()} data-testid="open-game">
              Open Armata
              <ExternalLink aria-hidden />
            </a>
            <a href={`${site}/developer`} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline" })}>
              Its Developer page (Your AIs)
              <ExternalLink aria-hidden />
            </a>
          </div>
          <ol className="flex list-decimal flex-col gap-3 pl-5 text-sm leading-relaxed">
            <li>
              On Armata&apos;s Developer page (<b>Your AIs</b>), make an AI and copy its credential. Do it in the browser
              you&apos;ll play in: the game keeps its list of AIs there.
            </li>
            <li>
              Connect it once on{" "}
              <Link href="/agents" className="text-primary underline-offset-4 hover:underline">
                Agents
              </Link>{" "}
              with that credential, and pick its commander: Claude, a tiny net, or the scripted one.
            </li>
            <li>
              In Armata, host a room: put your AI in one seat and the built-in AI on the other side, then ready and start.
            </li>
            <li>
              Watch its decisions here: why it did what it did, the orders it sent and how the game answered. To tell it what
              to do from the game itself, install the Commander extension (on{" "}
              <Link href="/agents" className="text-primary underline-offset-4 hover:underline">
                Agents
              </Link>
              ).
            </li>
          </ol>
        </div>
      </section>
      <DecisionDrawer variant="desktop" className="hidden md:flex" />
      <DecisionDrawer variant="mobile" className="md:hidden" />
      <PayloadDialog />
    </div>
  );
}
