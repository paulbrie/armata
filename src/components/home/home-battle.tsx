"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useDeepSubject } from "subjecto/react";
import { cn } from "@/lib/utils";
import { Download, Play, SkipForward } from "lucide-react";
import { BattleReplay } from "@/components/lab/battle-replay";
import { BattleLoading } from "@/components/lite/battle-loading";
import { BattleSummary, battleSummaryOf } from "@/components/lite/battle-summary";
import { CommanderNotes } from "@/components/lite/commander-card";
import { ChainOfCommandView } from "@/components/lite/chain-of-command";
import { Segmented } from "@/components/controls/knob";
import { $home } from "@/store/subjects";
import {
  downloadHomeBattle,
  homeBattleEnded,
  homeBattleFrames,
  homeBattleKills,
  homeBattleScene,
  loadHomeRecord,
  loadMyRuleSets,
  loadOwnHomeNetworks,
  OWN,
  resetHomeRecord,
  setHomeFreshMaps,
  setHomeMapSize,
  setHomeMyRules,
  setHomePick,
  setHomeShown,
  startHomeBattle,
  stopHomeBattle,
} from "@/store/actions/home";
import type { HomePick } from "@/store/types";

/**
 * #733, the home page's battle: two networks shown there fight on Armata's engine (#945: Lite Sim is gone), played
 * live in the visitor's own browser. The battle card (its map, its shots, its summary at the end), its stats as it plays, and
 * each side's commander in words. The visitor picks who plays each side and the map's size; a battle over, the next.
 */

const SELECT = "h-8 rounded-md border border-[#73dbff]/30 bg-[#07141d] px-2 text-xs text-[#e6f5ff] focus-visible:outline-2 focus-visible:outline-[#73dbff]";

function SidePick({ side, label }: { side: "blue" | "red"; label: string }) {
  const [networks] = useDeepSubject($home, "networks");
  const [own] = useDeepSubject($home, "own");
  const [pick] = useDeepSubject($home, "pick");
  const value: HomePick = pick[side];
  return (
    <label className="flex items-center gap-2 text-xs text-[#a9b0bb]">
      <span className={side === "blue" ? "text-[#73a9ff]" : "text-[#ff7a72]"}>{label}</span>
      <select className={SELECT} value={value} onChange={(event) => setHomePick(side, event.target.value as HomePick)}>
        <option value="random">a network at random</option>
        {networks.length > 0 && (
          <optgroup label="Shown on the home page">
            {networks.map((network) => (
              <option key={network.id} value={network.id}>
                {network.name} (gen. {network.generation})
              </option>
            ))}
          </optgroup>
        )}
        {own.some((network) => !networks.some((shown) => shown.id === network.id)) && (
          <optgroup label="Your networks (only you see these)">
            {own
              .filter((network) => !networks.some((shown) => shown.id === network.id))
              .map((network) => (
                <option key={network.id} value={`${OWN}${network.id}`}>
                  {network.name} (gen. {network.generation})
                </option>
              ))}
          </optgroup>
        )}
        {side === "red" && <option value="rules">Armata&apos;s AI</option>}
      </select>
    </label>
  );
}

/** the system's "reduce motion", as React reads a store (the server's render: no) */
const CALM = "(prefers-reduced-motion: reduce)";
const readCalm = () => window.matchMedia(CALM).matches;
const subscribeCalm = (listener: () => void) => {
  const query = window.matchMedia(CALM);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
};

export function HomeBattle() {
  const [battle] = useDeepSubject($home, "battle");
  const [mapSize] = useDeepSubject($home, "mapSize");
  const [freshMaps] = useDeepSubject($home, "freshMaps");
  const [record] = useDeepSubject($home, "record");
  const [myRules] = useDeepSubject($home, "myRules");
  const [myRuleSets] = useDeepSubject($home, "myRuleSets");
  const root = useRef<HTMLDivElement>(null);
  // it plays only on screen (a worker, a map of a few MB, a replay drawn each frame: not for a section scrolled away),
  // and with reduced motion only once asked
  const [visible, setVisible] = useState(false);
  const calm = useSyncExternalStore(subscribeCalm, readCalm, () => false);
  const [asked, setAsked] = useState(false);
  const active = visible && (!calm || asked);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting), { rootMargin: "200px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // a signed-in visitor's own saves, to pick from: read anew each time the page shows (signed out: none); the first
  // battle waits for them
  useEffect(() => {
    void loadOwnHomeNetworks(true);
    loadHomeRecord();
    loadMyRuleSets();
    // (rule sets built on Training in another tab: seen when it saves them, or when this one comes back to the front)
    const again = () => loadMyRuleSets();
    window.addEventListener("storage", again);
    window.addEventListener("focus", again);
    return () => {
      window.removeEventListener("storage", again);
      window.removeEventListener("focus", again);
    };
  }, []);

  useEffect(() => {
    if (!active) return;
    void startHomeBattle();
    return () => stopHomeBattle();
  }, [active]);
  // leaving the page: whatever plays stops (a battle started by a control while inactive too)
  useEffect(() => () => stopHomeBattle(), []);

  const scene = battle.ready ? homeBattleScene() : null;
  // the frames so far, a new array as more come (battle.frames counts them: this redraws then)
  const frames = homeBattleFrames().slice();
  const kills = homeBattleKills().slice();
  const upTo = frames.filter((frame) => frame.fightingS <= battle.shown + 0.01);
  const live = scene && upTo.length > 1 ? battleSummaryOf(upTo, scene) : null;

  return (
    <div ref={root} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <SidePick side="blue" label="West" />
          <SidePick side="red" label="East" />
          <Segmented
            label="Map"
            value={mapSize}
            options={[
              { value: "small", label: "Small" },
              { value: "medium", label: "Medium" },
              { value: "large", label: "Large" },
            ]}
            onChange={setHomeMapSize}
            hint="Armata's map: small (1.8 km, 3 zones), medium (2.4 km, 5), large (3 km, 7)"
          />
          {/* #945: a brand-new map each battle (on by default), else the home page's own seven */}
          <label
            className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#a9b0bb] hover:text-[#e6f5ff]"
            title="Each battle on a brand-new map, made by the server the first time (it can take a few seconds); unticked, one of the home page's seven maps"
          >
            <input
              type="checkbox"
              checked={freshMaps}
              onChange={(event) => setHomeFreshMaps(event.target.checked)}
              className="size-3.5 accent-[#73dbff] focus-visible:outline-2 focus-visible:outline-[#73dbff]"
            />
            New map each battle
          </label>
          {/* #945: West's units play the visitor's own rule sets (built on Training's settings card, in this browser) */}
          <label
            className={cn("inline-flex items-center gap-2 text-xs text-[#a9b0bb]", myRuleSets.length ? "cursor-pointer hover:text-[#e6f5ff]" : "cursor-not-allowed opacity-50")}
            title={
              myRuleSets.length
                ? `West's units of the kinds your rule sets name play by them instead of their networks (${myRuleSets.join(", ")}); its commander, and its other kinds, as they are`
                : "Build rule sets on Training (settings card, “Unit rules: built by hand”) in this browser first"
            }
          >
            <input
              type="checkbox"
              checked={myRules && myRuleSets.length > 0}
              disabled={myRuleSets.length === 0}
              onChange={(event) => setHomeMyRules(event.target.checked)}
              onFocus={() => loadMyRuleSets()}
              className="size-3.5 accent-[#73dbff] focus-visible:outline-2 focus-visible:outline-[#73dbff]"
            />
            West plays my unit rules{myRuleSets.length ? ` (${myRuleSets.length})` : ""}
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* #945: the battle's data as a file (its map, every frame so far, the kills, both commanders' words) */}
          <button
            type="button"
            onClick={() => void downloadHomeBattle()}
            disabled={!battle.ready}
            title="The battle on screen as a JSON file: its map, every second played so far (units, shots, the score), the kills and both commanders' decisions"
            className="inline-flex items-center gap-1.5 border border-[#73dbff]/40 px-3 py-1.5 text-xs tracking-[0.12em] text-[#e6f5ff] uppercase hover:border-[#73dbff] hover:bg-[#73dbff]/10 focus-visible:outline-2 focus-visible:outline-[#73dbff] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download aria-hidden className="size-3.5" /> Download battle
          </button>
          <button
            type="button"
            // (not playing: on screen, it's what "Play a battle" does; off screen, nothing starts)
            onClick={() => (active ? void startHomeBattle() : setAsked(true))}
            className="inline-flex items-center gap-1.5 border border-[#73dbff]/40 px-3 py-1.5 text-xs tracking-[0.12em] text-[#e6f5ff] uppercase hover:border-[#73dbff] hover:bg-[#73dbff]/10 focus-visible:outline-2 focus-visible:outline-[#73dbff]"
          >
            <SkipForward aria-hidden className="size-3.5" /> Next battle
          </button>
        </div>
      </div>

      <p className="text-xs text-[#a9b0bb]" aria-live="polite">
        {battle.mapSeed !== null ? `Map ${battle.mapSeed} · ` : ""}
        West: <span className="text-[#e6f5ff]">{battle.west ? `“${battle.west}”` : "fresh networks"}</span> · East:{" "}
        <span className="text-[#e6f5ff]">{battle.east ? `“${battle.east}”` : "Armata's AI"}</span> · played live in your browser on Armata&apos;s engine
      </p>
      {/* #945: the battles watched to the end, won by each side (kept in this browser) */}
      <p className="-mt-2 text-xs text-[#a9b0bb]" aria-live="polite" title="Battles watched to the end in this browser, as Armata judged them (whoever played each side)">
        Victories: West <span className="text-[#e6f5ff] tabular-nums">{record.west}</span> · East{" "}
        <span className="text-[#e6f5ff] tabular-nums">{record.east}</span>
        {record.draws > 0 && (
          <>
            {" "}
            · draws <span className="text-[#e6f5ff] tabular-nums">{record.draws}</span>
          </>
        )}
        {record.west + record.east + record.draws > 0 && (
          <>
            {" "}
            ·{" "}
            <button type="button" onClick={() => resetHomeRecord()} className="underline decoration-dotted underline-offset-2 hover:text-[#e6f5ff] focus-visible:outline-2 focus-visible:outline-[#73dbff]">
              reset
            </button>
          </>
        )}
      </p>

      {!active ? (
        <div className="flex aspect-[4/3] max-h-[70vh] w-full flex-col items-center justify-center gap-3 rounded-lg border border-[#73dbff]/20 bg-[#07141d]/80">
          {calm && !asked ? (
            <>
              <p className="max-w-sm text-center text-xs text-[#a9b0bb]">Your system asks for less motion: the battle starts when you ask.</p>
              <button
                type="button"
                onClick={() => setAsked(true)}
                className="inline-flex items-center gap-1.5 border border-[#73dbff]/40 px-3 py-1.5 text-xs tracking-[0.12em] text-[#e6f5ff] uppercase hover:border-[#73dbff] hover:bg-[#73dbff]/10 focus-visible:outline-2 focus-visible:outline-[#73dbff]"
              >
                <Play aria-hidden className="size-3.5" /> Play a battle
              </button>
            </>
          ) : (
            <p className="text-xs text-[#a9b0bb]">The battle starts as you reach it.</p>
          )}
        </div>
      ) : battle.problem ? (
        <p role="alert" className="text-sm text-[#ff7a72]">
          {battle.problem}
        </p>
      ) : scene && (battle.frames > 0 || battle.over) ? (
        <BattleReplay
          key={battle.id}
          scene={scene}
          frames={frames}
          live={!battle.over}
          kills={kills}
          onFrame={(index) => setHomeShown(frames[index]?.fightingS ?? 0)}
          onEnd={() => homeBattleEnded(battle.id)}
          summary={() => {
            const data = battleSummaryOf(frames, scene);
            return data ? <BattleSummary data={data} /> : null;
          }}
        />
      ) : (
        <BattleLoading step={battle.loading === "saves" ? "map" : battle.loading} since={null} mapSeed={battle.mapSeed ?? 0} />
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <section aria-label="The battle's stats" className="rounded-lg border border-[#73dbff]/20 bg-[#07141d]/80 p-3">
          {live ? <BattleSummary data={live} live={{ timeS: battle.shown }} /> : <p className="text-xs text-[#a9b0bb]">The battle&apos;s stats start with its first seconds.</p>}
        </section>
        {(["blue", "red"] as const).map((side) => (
          <section key={side} aria-label={`${side === "blue" ? "West" : "East"}'s commander`} className="flex flex-col gap-2 rounded-lg border border-[#73dbff]/20 bg-[#07141d]/80 p-3">
            <h3 className={`text-xs tracking-[0.12em] uppercase ${side === "blue" ? "text-[#73a9ff]" : "text-[#ff7a72]"}`}>
              {side === "blue" ? "West" : "East"}&apos;s commander{side === "red" && !battle.east ? ": Armata's AI" : ""}
            </h3>
            {side === "red" && !battle.east ? (
              <p className="text-xs text-[#a9b0bb]">Armata&apos;s AI plays by its own rules: there&apos;s no network to put into words.</p>
            ) : (
              <CommanderNotes notes={battle.notes[side]} shown={battle.shown} className="max-h-80 overflow-y-auto" />
            )}
          </section>
        ))}
      </div>

      {/* each side's chain of command: its commander's orders to each kind, each unit's own choice, the zones */}
      <div className={`grid gap-4 ${battle.east ? "lg:grid-cols-2" : ""}`}>
        {(["blue", "red"] as const)
          .filter((side) => side === "blue" || battle.east)
          .map((side) => (
            <section key={side} aria-label={`${side === "blue" ? "West" : "East"}'s chain of command`} className="flex flex-col gap-2 rounded-lg border border-[#73dbff]/20 bg-[#07141d]/80 p-3">
              <h3 className={`text-xs tracking-[0.12em] uppercase ${side === "blue" ? "text-[#73a9ff]" : "text-[#ff7a72]"}`}>
                {side === "blue" ? "West" : "East"}&apos;s chain of command
              </h3>
              <ChainOfCommandView frames={frames} shown={battle.shown} notes={battle.notes[side]} side={side} />
            </section>
          ))}
      </div>
    </div>
  );
}
