"use client";

import { useEffect } from "react";
import { useDeepSubject } from "subjecto/react";
import { $home } from "@/store/subjects";
import { loadTrainingBattles } from "@/store/actions/home";

/** How often the hero reads the count again (training tabs report about once a minute). */
const REFRESH_MS = 60_000;

/**
 * The hero's count: every training battle played, on the players' own computers (the server's count: each training
 * tab reports its battles; those before the count began estimated from the charts kept in the saves). Its line is
 * there from the start, a dash until the number comes, so nothing moves when it does.
 */
export function TrainingBattlesCount({ className = "" }: { className?: string }) {
  const [total] = useDeepSubject($home, "trainingBattles");
  useEffect(() => {
    void loadTrainingBattles();
    const timer = setInterval(() => void loadTrainingBattles(), REFRESH_MS);
    return () => clearInterval(timer);
  }, []);
  return (
    <p className={`flex flex-wrap items-baseline gap-x-3 gap-y-1 ${className}`} aria-live="polite">
      <span className="font-[family-name:var(--font-display)] text-4xl leading-none tracking-[0.04em] text-[#73dbff] tabular-nums sm:text-5xl">
        {total === null ? "—" : total.toLocaleString("en-US")}
      </span>
      <span className="text-xs tracking-[0.16em] text-[#a9b0bb] uppercase">training battles played on the players&apos; computers</span>
    </p>
  );
}
