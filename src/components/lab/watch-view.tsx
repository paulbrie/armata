"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDeepSubject } from "subjecto/react";
import { WatchCard } from "@/components/lab/watch-card";
import { $lab } from "@/store/subjects";
import { startLab, stopLab } from "@/store/actions/lab";

/**
 * /lab/watch (#416): one kept network's game, drawn from above as it is played. A page of its own: the replay grows
 * as the game plays, and the lab's page (trainings, charts, the cores) stays put. A training this tab plays goes on
 * meanwhile (lab-run is module state).
 */
export function WatchView() {
  const router = useRouter();
  const [error] = useDeepSubject($lab, "error");

  useEffect(() => {
    void startLab({ navigate: (href) => router.replace(href), next: "/lab/watch" });
    return () => stopLab();
  }, [router]);

  return (
    <section className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
      <div className="flex flex-col gap-1">
        <Link href="/lab" className="w-fit text-sm text-muted-foreground underline-offset-4 hover:underline">
          ← Lab
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">Watch a game</h1>
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <WatchCard />
    </section>
  );
}
