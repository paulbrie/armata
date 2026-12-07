"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useDeepSubject } from "subjecto/react";
import { $networks } from "@/store/subjects";
import { loadExposedNetworks } from "@/store/actions/networks";
import type { ExposedNetwork } from "@/schemas/entities/tnn";

/** Best record first: the share of exam games won, then the most games, then the newest; no exam last. */
export function rankNetworks(networks: readonly ExposedNetwork[]): ExposedNetwork[] {
  const share = (network: ExposedNetwork) => (network.exam && network.exam.games > 0 ? network.exam.wins / network.exam.games : -1);
  return [...networks].sort(
    (a, b) => share(b) - share(a) || (b.exam?.games ?? 0) - (a.exam?.games ?? 0) || b.exposedAt.localeCompare(a.exposedAt),
  );
}

/**
 * The home page's board (#429): the tiny nets their owners show on /networks, best record first, as the public
 * list gives them. Only what was measured: a network without an exam says so.
 */
export function ArenaBoard({ limit = 5 }: { limit?: number }) {
  const [exposed] = useDeepSubject($networks, "exposed");
  const [status] = useDeepSubject($networks, "status");

  useEffect(() => {
    void loadExposedNetworks();
  }, []);

  const shown = rankNetworks(exposed).slice(0, limit);

  return (
    <div className="flex flex-col gap-3" data-testid="arena-board">
      {status === "loading" && shown.length === 0 && <p className="text-sm text-[#a9b0bb]">Loading the board…</p>}
      {status === "error" && (
        <p className="text-sm text-[#a9b0bb]">
          The board didn&apos;t load.{" "}
          <button type="button" onClick={() => void loadExposedNetworks()} className="text-[#73dbff] underline underline-offset-4">
            Try again
          </button>
        </p>
      )}
      {status === "ready" && shown.length === 0 && <p className="text-sm text-[#a9b0bb]">No network is on the board yet.</p>}
      {shown.length > 0 && (
        <ol className="flex flex-col divide-y divide-[#73dbff]/15 border-y border-[#73dbff]/15">
          {shown.map((network, index) => (
            <li key={network.id} className="grid grid-cols-[2.5rem_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 py-3 sm:grid-cols-[2.5rem_minmax(0,1fr)_auto]">
              <span className="font-[family-name:var(--font-display)] text-2xl text-[#73dbff] tabular-nums">{String(index + 1).padStart(2, "0")}</span>
              <span className="min-w-0">
                <span className="block truncate text-[#e6f5ff]">{network.name}</span>
                <span className="block text-xs text-[#a9b0bb]">
                  tiny net · version {network.inputVersion} · {network.weightCount} weights
                </span>
              </span>
              <span className="col-start-2 text-sm text-[#e6f5ff] tabular-nums sm:col-start-auto sm:text-right">
                {network.exam ? (
                  <>
                    won <span className="text-[#8cf29e]">{network.exam.wins}</span> of {network.exam.games}
                  </>
                ) : (
                  <span className="text-[#a9b0bb]">no exam yet</span>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}
      <Link
        href="/networks"
        className="self-start text-xs tracking-[0.16em] text-[#73dbff] uppercase underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-4 focus-visible:outline-[#73dbff]"
      >
        Every network, and how to run one →
      </Link>
    </div>
  );
}
