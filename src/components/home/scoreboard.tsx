"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useDeepSubject } from "subjecto/react";
import { $home } from "@/store/subjects";
import { loadScoreboard } from "@/store/actions/scoreboard";
import { timeBattlegroupDecision, timeTinyNetDecision, type TimedDecision } from "@/components/home/scoreboard-timing";
import { decisionTime, share } from "@/components/home/scoreboard-format";
import { DEFAULT_CONFIG } from "@/lib/lite/defaults";
import type { ScoreboardChampion, ScoreboardClaude } from "@/schemas/api/scoreboard";

const DISPLAY = "font-[family-name:var(--font-display)] uppercase";
const FOCUS = "focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-4 focus-visible:outline-[#73dbff]";

/**
 * #868, the hero's scoreboard: the tale of the tape, small against large, in measured numbers only. The best battlegroup
 * shown on /networks (by its last evaluation against Armata's AI) beside Claude: how big each is, how long a decision
 * takes, and how each did against Armata's own AI; each line says where its numbers come from. The battlegroup's
 * decision is timed here, in the visitor's browser (a few hundredths of a second of work, when the page is idle);
 * Claude's from its recorded decisions (orders sent included, so the two aren't set against each other as a ratio).
 * Claude's size isn't published: the board says so. #927: one tiny net's decision is timed too (the first commander's
 * shape, 365 weights), and a battlegroup's before any is evaluated, at Training's default size.
 */
export function Scoreboard({ className = "" }: { className?: string }) {
  const [scoreboard] = useDeepSubject($home, "scoreboard");
  const champion = scoreboard.board?.champion ?? null;
  const claude = scoreboard.board?.claude ?? null;
  // once the board is read (or can't be): the champion's size, else a battlegroup at Training's default
  const settled = scoreboard.board !== null || scoreboard.status === "failed";
  const timed = useTimedDecision(settled ? (champion?.hidden ?? DEFAULT_CONFIG.hidden) : null);

  useEffect(() => {
    void loadScoreboard();
  }, []);

  return (
    <section aria-labelledby="scoreboard-title" data-testid="scoreboard" className={`relative border border-[#73dbff]/30 bg-[#050f17]/85 ${className}`}>
      <span aria-hidden className="absolute -top-px -left-px size-3 border-t-2 border-l-2 border-[#73dbff]" />
      <span aria-hidden className="absolute -right-px -bottom-px size-3 border-r-2 border-b-2 border-[#73dbff]" />
      <header className="flex flex-col gap-1 border-b border-[#73dbff]/15 px-5 py-4">
        <p className="text-[0.65rem] tracking-[0.22em] text-[#73dbff] uppercase">The tale of the tape · measured</p>
        <h2 id="scoreboard-title" className={`${DISPLAY} text-2xl tracking-[0.06em] text-[#f4fbff]`}>
          Small against large
        </h2>
      </header>

      {scoreboard.status === "failed" && !scoreboard.board ? (
        <p className="px-5 py-6 text-sm text-[#a9b0bb]">The scoreboard can&apos;t be read just now.</p>
      ) : (
        <table className="w-full table-fixed border-collapse text-left text-sm">
          <caption className="sr-only">The best network shown here beside Claude: size, time per decision, and record against Armata&apos;s AI</caption>
          <colgroup>
            <col className="w-[5.5rem] sm:w-28" />
            <col />
            <col />
          </colgroup>
          <thead>
            <tr className="border-b border-[#73dbff]/15 align-bottom">
              <td />
              <th scope="col" className="px-3 py-3 font-normal">
                <span className="block text-[0.6rem] tracking-[0.18em] text-[#8cf29e] uppercase">Tiny nets</span>
                {champion ? (
                  <Link href="/networks" className={`${FOCUS} block truncate text-[#e6f5ff] underline-offset-4 hover:underline`} title={champion.name}>
                    {champion.name}
                  </Link>
                ) : (
                  <span className="block text-[#e6f5ff]">{scoreboard.board ? "None yet" : "…"}</span>
                )}
                {champion?.trainedBy && <span className="block truncate text-xs text-[#a9b0bb]">by {champion.trainedBy}</span>}
              </th>
              <th scope="col" className="px-3 py-3 font-normal">
                <span className="block text-[0.6rem] tracking-[0.18em] text-[#ff6152] uppercase">Language model</span>
                <span className="block text-[#e6f5ff]">Claude</span>
                <span className="block text-xs text-[#a9b0bb]">via Claude Code</span>
              </th>
            </tr>
          </thead>
          <tbody>
            <Row label="Size">
              <Cell
                big={champion ? champion.weights.toLocaleString("en-US") : "—"}
                unit={champion ? "weights" : undefined}
                note={champion ? `${champion.networks} networks of ${champion.hidden} hidden neurons` : undefined}
              />
              <Cell big="?" note="not published by its maker" />
            </Row>
            <Row label="One decision">
              <Cell big={timed ? <Time ms={timed.battlegroup.ms} /> : "…"} note={timed ? undefined : "timing in your browser…"}>
                {timed && (
                  <>
                    <span className="mt-1 block text-xs leading-snug text-[#a9b0bb]">
                      {champion ? "the battlegroup" : "a battlegroup"}: all {timed.battlegroup.networks} networks,{" "}
                      {timed.battlegroup.weights.toLocaleString("en-US")} weights
                    </span>
                    <span data-testid="tiny-net-time" className={`${DISPLAY} mt-3 block text-lg leading-none tracking-[0.04em] text-[#f4fbff] tabular-nums`}>
                      <Time ms={timed.tiny.ms} />
                    </span>
                    <span className="mt-1 block text-xs leading-snug text-[#a9b0bb]">
                      one tiny net: {timed.tiny.weights.toLocaleString("en-US")} weights, the first commander. Both timed in your browser just now
                    </span>
                  </>
                )}
              </Cell>
              <Cell
                big={claude?.medianMs != null ? <Time ms={claude.medianMs} /> : "—"}
                note={
                  claude?.medianMs != null
                    ? `median of ${claude.decisions.toLocaleString("en-US")} decisions in its battles, orders sent included`
                    : "no decision recorded yet"
                }
              />
            </Row>
            <Row label="Against Armata's AI">
              <ChampionRecord champion={champion} loaded={scoreboard.board !== null} />
              <ClaudeRecord claude={claude} />
            </Row>
          </tbody>
        </table>
      )}

      <footer className="flex flex-col gap-2 border-t border-[#73dbff]/15 px-5 py-4 text-xs leading-relaxed text-[#a9b0bb]">
        <p>
          Tiny nets: the battlegroup shown on{" "}
          <Link href="/networks" className={`${FOCUS} text-[#73dbff] underline-offset-4 hover:underline`}>
            Networks
          </Link>{" "}
          with the best last evaluation against Armata&apos;s AI, on maps it never trained on. Claude: its finished games on
          armata.game where every enemy was Armata&apos;s built-in AI, totals only; the AI&apos;s level isn&apos;t recorded for them.
        </p>
      </footer>
    </section>
  );
}

interface TimedDecisions {
  battlegroup: TimedDecision;
  tiny: TimedDecision;
}

/** A battlegroup's decision (at `hidden`) and one tiny net's, timed when the page is idle (none: null until then). */
function useTimedDecision(hidden: number | null): TimedDecisions | null {
  const [timed, setTimed] = useState<{ hidden: number; result: TimedDecisions } | null>(null);
  useEffect(() => {
    if (hidden === null || hidden <= 0) return;
    const run = () => setTimed({ hidden, result: { battlegroup: timeBattlegroupDecision(hidden), tiny: timeTinyNetDecision() } });
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(run, { timeout: 2000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(run, 300);
    return () => window.clearTimeout(id);
  }, [hidden]);
  return timed && timed.hidden === hidden ? timed.result : null;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <tr className="border-b border-[#73dbff]/10 align-top last:border-b-0">
      <th scope="row" className="py-3 pr-1 pl-5 text-[0.65rem] font-normal tracking-[0.16em] text-[#a9b0bb] uppercase">
        {label}
      </th>
      {children}
    </tr>
  );
}

/** A time as the board writes it, its unit in lower case (the display face's capitals make "µs" read "MS", #927) */
function Time({ ms }: { ms: number }) {
  const text = decisionTime(ms);
  const at = text.lastIndexOf(" ");
  return (
    <>
      {text.slice(0, at + 1)}
      <span className="normal-case">{text.slice(at + 1)}</span>
    </>
  );
}

function Cell({ big, unit, note, children }: { big: ReactNode; unit?: string; note?: string; children?: ReactNode }) {
  return (
    <td className="px-3 py-3">
      <span className={`${DISPLAY} text-2xl leading-none tracking-[0.04em] text-[#f4fbff] tabular-nums sm:text-3xl`}>{big}</span>
      {unit && <span className="ml-1.5 text-xs text-[#a9b0bb]">{unit}</span>}
      {children}
      {note && <span className="mt-1 block text-xs leading-snug text-[#a9b0bb]">{note}</span>}
    </td>
  );
}

/** a share won as a thin bar (decorative: the numbers beside it say it) */
function Bar({ percent }: { percent: number }) {
  return (
    <span aria-hidden className="mt-2 block h-1 w-full bg-[#73dbff]/15">
      <span className="block h-full bg-[#73dbff]" style={{ width: `${percent}%` }} />
    </span>
  );
}

function ChampionRecord({ champion, loaded }: { champion: ScoreboardChampion | null; loaded: boolean }) {
  if (!champion) return <Cell big="—" note={loaded ? "no battlegroup evaluated against it yet" : undefined} />;
  const percent = share(champion.wins, champion.maps);
  return (
    <Cell big={`${champion.wins}/${champion.maps}`} unit="maps won" note={`at its ${champion.level} level, generation ${champion.judged ?? champion.generation}`}>
      <Bar percent={percent} />
    </Cell>
  );
}

function ClaudeRecord({ claude }: { claude: ScoreboardClaude | null }) {
  if (!claude) return <Cell big="—" />;
  if (claude.games === 0) return <Cell big="—" note="no finished game against it recorded yet" />;
  const percent = share(claude.won, claude.games);
  const drawn = claude.drawn ? ` · ${claude.drawn} drawn` : "";
  return (
    <Cell big={`${claude.won}/${claude.games}`} unit="games won" note={`${claude.lost} lost${drawn}, live games`}>
      <Bar percent={percent} />
    </Cell>
  );
}
