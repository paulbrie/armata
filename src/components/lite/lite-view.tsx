"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useDeepSubject } from "subjecto/react";
import { formatDistanceToNowStrict } from "date-fns";
import { Activity, AreaChart, Cable, Crown, GitFork, Expand, MessageSquareText, Shrink, Download, LineChart, ListOrdered, Network, Pause, Play, RotateCcw, Save, SkipForward, SlidersHorizontal, Swords, Trophy, Upload } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { BattleReplay, type UnitOrderMark } from "@/components/lab/battle-replay";
import type { FrameUnit } from "@/lib/armata/sim/frames";
import type { WatchFrame } from "@/lib/lite/armata/watch";
import { ZONE_NAMES } from "@/lib/lite/armata/commander-net";
import { LiteChart } from "@/components/lite/lite-chart";
import { MACHINE, NetworkCard } from "@/components/lite/network-card";
import { AgainstSelect, againstLabel, evaluationLabel, WestSelect, westLabel } from "@/components/lite/against-select";
import { BattleLoading } from "@/components/lite/battle-loading";
import { BattleSummary, battleSummaryOf } from "@/components/lite/battle-summary";
import { BattleChartsCard, CommanderCard } from "@/components/lite/commander-card";
import { CoresProgress } from "@/components/lite/cores-progress";
import { ChainOfCommand } from "@/components/lite/chain-of-command";
import { OrdersCard } from "@/components/lite/orders-card";
import { SavedCard } from "@/components/lite/saved-card";
import { Desk, type DeskWidget } from "@/components/desk/desk";
import { NumberField } from "@/components/lite/number-field";
import { Knob, Segmented } from "@/components/controls/knob";
import { knobLabel, rewardScale } from "@/lib/knob";
import { appliesTo, type UnitRewardKey } from "@/lib/lite/armata/kind-rewards";
import { DEFAULT_CONFIG, DEFAULT_REWARDS, EVAL_SEEDS } from "@/lib/lite/defaults";
import { LITE_DURATION_MAX, LITE_EVAL_EVERY_MAX } from "@/schemas/entities/lite";
import { PoolPicker, PoolWins } from "@/components/lite/pool-picker";
import { DrillPicker, FocusPicker } from "@/components/lite/focus-picker";
import { BridgeCard } from "@/components/lab/bridge-card";
import { $lite } from "@/store/subjects";
import { loadCurrentUser } from "@/store/actions/auth";
import {
  backToLiteBest,
  closeLite,
  exportLite,
  importLite,
  newLiteWatchBattle,
  openLite,
  type LiteSim,
  pauseLiteTraining,
  resetLiteTraining,
  liteWatchEnded,
  liteWatchFrames,
  liteWatchKills,
  liteWatchScene,
  setLiteCores,
  setLiteRunFor,
  setLiteKindReward,
  clearLiteKindRewards,
  setLiteWatchShown,
  startLiteTraining,
  updateLiteConfig,
  updateLiteRewards,
} from "@/store/actions/lite";
import { HIDDEN_SIZES } from "@/lib/lite/brain";
import type { RewardWeights } from "@/lib/lite/sim";
import { REVERT_DROP, type SlotKind } from "@/lib/lite/trainer";
import { ARMATA_KINDS as KINDS, type ArmataKind as UnitKind } from "@/lib/lite/armata/kinds";

/**
 * #469, /training (/lite until #733): West's networks learn Armata's battles in this browser, on Armata's engine
 * (Armata Sim, /training) or on Lite Sim (/training/lite: the same maps, catalogue, rules and networks, distilled to
 * play a battle in a fraction of a second, to try a training before it runs on Armata). Each simulator has its own copy
 * of the networks in this browser. The cards are widgets on a desk (`components/desk`): moved, resized, folded, hidden
 * and put back, as this browser remembers; a phone stacks them.
 */

/** the sides' colours, as the battle's drawing has them */
const SIDE_COLOR = { blue: "#2a78d6", red: "#e34948" } as const;

/** a reward's weight (the numbers of RewardWeights; `byKind` is a kind's overrides of the unit ones) */
type RewardKey = Exclude<keyof RewardWeights, "byKind">;

const REWARDS: { key: RewardKey; label: string; hint: string; who: "unit" | "commander" }[] = [
  { key: "damage", label: "Damage", hint: "per whole enemy unit's strength it takes off (shared by those aiming at it); ×1.5 on attack orders, ×0.5 on survival", who: "unit" },
  { key: "kill", label: "Kill", hint: "each enemy Armata credits it with; weighted by the stance as damage", who: "unit" },
  { key: "death", label: "Death", hint: "once, when it's destroyed; ×0.5 on attack orders, ×1.5 on survival", who: "unit" },
  { key: "follow", label: "Following orders", hint: "per metre closer to its spot in the zone its commander sends it to", who: "unit" },
  { key: "cover", label: "Cover", hint: "per second a ground unit spends in cover (a house it occupies, a tree line) with an enemy within 800 m or its weapons' reach", who: "unit" },
  { key: "support", label: "Support", hint: "per second within 300 m of a friend in contact (an enemy identified within its reach); damage to an enemy firing at one of ours counts double", who: "unit" },
  { key: "teamWin", label: "Match won", hint: "each kind that fought, when the match is won (lost: minus); holding all three zones ends it", who: "unit" },
  { key: "take", label: "Taking", hint: "per second a ground unit stands in a zone not ours (the enemy's, nobody's, contested)", who: "unit" },
  { key: "loiter", label: "Loitering", hint: "per second in a quiet zone of ours (no enemy within 600 m) beyond its garrison of two (negative: move on)", who: "unit" },
  { key: "counter", label: "Counter", hint: "a unit bought to counter a threat (air defence against helicopters…): per whole enemy unit of that threat it damages, on top", who: "unit" },
  { key: "resupply", label: "Resupply", hint: "a supply truck: per unit's strength or ammunition it gives back to a friend within 50 m", who: "unit" },
  { key: "steady", label: "Artillery steady", hint: "artillery: per second it stands still with an enemy its side has identified in range", who: "unit" },
  { key: "teamKill", label: "Enemy destroyed", hint: "each enemy unit lost, whoever got it, per 200 credits of its price", who: "commander" },
  { key: "armourKill", label: "Armour destroyed", hint: "each enemy tank lost, on top of Enemy destroyed, per 200 credits of its price (a T-90: about 2): answering tanks with tanks", who: "commander" },
  { key: "teamLoss", label: "Unit lost", hint: "each of its own lost, per 200 credits of its price (an Apache: about 2, a squad: under 0.5)", who: "commander" },
  { key: "win", label: "Match won", hint: "the match won, as Armata judges it (lost: minus); holding all three zones ends it", who: "commander" },
  { key: "score", label: "Score margin", hint: "per point of Armata's score (zones held over time) it gains on the enemy, or loses", who: "commander" },
  { key: "capture", label: "Zone taken", hint: "each zone it takes", who: "commander" },
  { key: "zoneLost", label: "Zone lost", hint: "each zone of its own it loses", who: "commander" },
  { key: "teamZone", label: "Zone held under threat", hint: "per second, for each zone blue holds while an enemy is within 600 m or taking it (a quiet zone pays nothing)", who: "commander" },
];

/** each kind's name on the Unit rewards' switch */
const KIND_LABEL: Record<UnitKind, string> = {
  infantry: "Infantry",
  tank: "Tanks",
  helicopter: "Helicopters",
  transport: "IFVs",
  artillery: "Artillery",
  airDefense: "Air defence",
  supply: "Supply",
  aircraft: "Jets",
};

const SHAPE: Record<UnitKind, string> = { infantry: "●", tank: "■", helicopter: "▲", transport: "▬", artillery: "⬢", airDefense: "◆", supply: "✚", aircraft: "✈" };

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};


const SIMS: { sim: LiteSim; href: string; label: string; hint: string }[] = [
  { sim: "armata", href: "/training", label: "Armata Sim", hint: "Armata's own engine: the real battles, about 10 s each per core" },
  { sim: "lite", href: "/training/lite", label: "Lite Sim", hint: "Armata's battles distilled: the same maps, units and rules, a battle in a fraction of a second" },
];

/**
 * A card as a widget's content: the widget's header has its title, so the card's own frame and title go (its
 * description and content stay).
 */
const BARE =
  "[&>[data-slot=card]]:gap-3 [&>[data-slot=card]]:rounded-none [&>[data-slot=card]]:border-0 [&>[data-slot=card]]:bg-transparent [&>[data-slot=card]]:py-0 [&>[data-slot=card]]:shadow-none [&>[data-slot=card]]:ring-0 [&>[data-slot=card]>[data-slot=card-header]]:px-0 [&>[data-slot=card]>[data-slot=card-content]]:px-0 [&>[data-slot=card]>[data-slot=card-header]>[data-slot=card-title]]:hidden";

const bare = (card: React.ReactNode) => <div className={BARE}>{card}</div>;

/** The desk's widgets, where they start (a desk ~1200 px wide has 12 columns; a row is 48 px). */
const WIDGETS: Omit<DeskWidget, "children">[] = [
  { id: "battle", title: "The battle", icon: <Swords aria-hidden />, defaultAt: { c: 0, r: 0, w: 8, h: 16 }, minW: 4, minH: 6 },
  { id: "training", title: "Training", icon: <Activity aria-hidden />, defaultAt: { c: 8, r: 0, w: 4, h: 16 } },
  { id: "chain", title: "Chain of command", icon: <GitFork aria-hidden />, defaultAt: { c: 0, r: 16, w: 8, h: 12 }, minW: 5 },
  { id: "commander", title: "Commander", icon: <MessageSquareText aria-hidden />, defaultAt: { c: 8, r: 16, w: 4, h: 12 } },
  { id: "charts", title: "Battle charts", icon: <AreaChart aria-hidden />, defaultAt: { c: 6, r: 28, w: 6, h: 10 } },
  { id: "progress", title: "Progress", icon: <LineChart aria-hidden />, defaultAt: { c: 0, r: 28, w: 6, h: 9 } },
  { id: "network", title: "The network", icon: <Network aria-hidden />, defaultAt: { c: 6, r: 38, w: 6, h: 13 } },
  { id: "orders", title: "Orders", icon: <ListOrdered aria-hidden />, defaultAt: { c: 0, r: 37, w: 6, h: 10 } },
  { id: "rewards", title: "Unit rewards", icon: <Trophy aria-hidden />, defaultAt: { c: 6, r: 51, w: 6, h: 9 } },
  { id: "commander-rewards", title: "Commander rewards", icon: <Crown aria-hidden />, defaultAt: { c: 6, r: 60, w: 6, h: 7 } },
  { id: "settings", title: "Settings", icon: <SlidersHorizontal aria-hidden />, defaultAt: { c: 0, r: 55, w: 6, h: 9 } },
  { id: "saved", title: "Saved on the server", icon: <Save aria-hidden />, defaultAt: { c: 0, r: 47, w: 6, h: 8 } },
  { id: "bridge", title: "Bridge", icon: <Cable aria-hidden />, defaultAt: { c: 6, r: 67, w: 6, h: 6 } },
];

/** this browser's choice of the page's width (a large screen: centred, or all of it) */
const WIDTH_KEY = "armata_training_width";

const widthListeners = new Set<() => void>();
const readWidth = () => {
  try {
    return localStorage.getItem(WIDTH_KEY) === "full";
  } catch {
    return false; // storage blocked: centred
  }
};
const subscribeWidth = (listener: () => void) => {
  widthListeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    widthListeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
};

/** the centred page's room for the desk (max-w-6xl, or 1600 px from 2xl, less its padding): its 12 columns' span */
const CENTRED_DESK_PX = { base: 1152 - 48, wide: 1600 - 48 };
const WIDE_SCREEN = "(min-width: 1536px)";
const readWideScreen = () => window.matchMedia(WIDE_SCREEN).matches;
const subscribeWideScreen = (listener: () => void) => {
  const query = window.matchMedia(WIDE_SCREEN);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
};

/** Centred or the whole screen, as this browser chose (the server's render and the first one: centred). */
function usePageWidth(): [boolean, (wide: boolean) => void] {
  const wide = useSyncExternalStore(subscribeWidth, readWidth, () => false);
  const choose = (next: boolean) => {
    try {
      localStorage.setItem(WIDTH_KEY, next ? "full" : "centred");
    } catch {
      // storage blocked: nothing kept
    }
    for (const listener of widthListeners) listener();
  };
  return [wide, choose];
}

export function LiteView({ sim }: { sim: LiteSim }) {
  const [wide, setWide] = usePageWidth();
  // at full width the cards keep the centred page's size: the room beyond is for more of them
  const wideScreen = useSyncExternalStore(subscribeWideScreen, readWideScreen, () => false);
  const [training] = useDeepSubject($lite, "training");
  const [history] = useDeepSubject($lite, "history");
  const [notice] = useDeepSubject($lite, "notice");
  const [error] = useDeepSubject($lite, "error");

  useEffect(() => {
    void loadCurrentUser();
    openLite(sim);
    return () => closeLite();
  }, [sim]);

  const content: Record<string, React.ReactNode> = {
    battle: bare(<WatchCard />),
    commander: <CommanderCard />,
    chain: <ChainOfCommand />,
    charts: <BattleChartsCard />,
    training: bare(<TrainingCard sim={sim} />),
    progress: (
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted-foreground">
          The evaluation is the networks as they are, on the same maps every generation, against East as in training (whoever
          East plays in the battle on screen); the mean is that generation&apos;s battles (each unit&apos;s weights nudged).
        </p>
        <LiteChart history={history} />
      </div>
    ),
    network: bare(<NetworkCard />),
    orders: bare(<OrdersCard />),
    rewards: bare(<RewardsCard who="unit" />),
    "commander-rewards": bare(<RewardsCard who="commander" />),
    settings: bare(<SettingsCard />),
    saved: bare(<SavedCard />),
    bridge: bare(
      <BridgeCard
        description={
          <>
            Let an agent (Claude, on the server) train these networks on this computer: it reads the training, changes its settings,
            starts and pauses it. Its steps show in the floating bridge window. One pairing serves the Lab too.
          </>
        }
      />,
    ),
  };
  const widgets: DeskWidget[] = WIDGETS.map((widget) => ({ ...widget, children: content[widget.id] }));

  return (
    <main className={cn("mx-auto flex w-full flex-1 flex-col gap-4 px-4 py-6 sm:px-6", wide ? "max-w-none" : "max-w-6xl 2xl:max-w-[1600px]")}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Training</h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            {sim === "lite" ? (
              <>
                Lite Sim: Armata&apos;s battles distilled (the same maps, catalogue, rules of the match and networks, played on open ground in
                half-second steps), a battle in a fraction of a second, to try a training before it runs on Armata&apos;s engine. A network
                trained here plays there unchanged: save it on the server and load it on Armata Sim.
              </>
            ) : (
              <>
                West against East in Armata&apos;s own battles, played by its engine in this browser, on maps the server makes: West&apos;s
                commander network buys its army and sends each kind to a zone, to attack or to survive; each kind&apos;s own small network
                gives its units their orders. East is Armata&apos;s built-in AI. A tiny net commanding alone: the{" "}
                <Link href="/lab" className="underline">
                  Lab
                </Link>
                .
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        {/* the page's width (only a screen wider than the centred page shows a difference) */}
        <div role="group" aria-label="Page width" className="hidden rounded-lg border p-0.5 xl:inline-flex">
          {([false, true] as const).map((full) => (
            <button
              key={String(full)}
              type="button"
              aria-pressed={wide === full}
              title={full ? "Use the whole screen" : "Keep the cards centred"}
              onClick={() => setWide(full)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring",
                wide === full ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted",
              )}
            >
              {full ? <Expand aria-hidden className="size-4" /> : <Shrink aria-hidden className="size-4" />}
              {full ? "Full width" : "Centred"}
            </button>
          ))}
        </div>
        <nav aria-label="Simulator" className="inline-flex rounded-lg border p-0.5">
          {SIMS.map((each) => (
            <Link
              key={each.sim}
              href={each.href}
              title={`${each.hint}${training === "running" && each.sim !== sim ? " (switching stops this training; its networks are kept)" : ""}`}
              aria-current={each.sim === sim ? "page" : undefined}
              className={cn(
                "rounded-md px-3 py-1 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring",
                each.sim === sim ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted",
              )}
            >
              {each.label}
            </Link>
          ))}
        </nav>
        </div>
      </div>

      {(error || notice) && (
        <p role={error ? "alert" : "status"} className={cn("text-sm", error ? "text-destructive" : "text-muted-foreground")}>
          {error ?? notice}
        </p>
      )}

      <Desk storageKey="armata_training_desk" widgets={widgets} columns={12} columnsWithin={wideScreen ? CENTRED_DESK_PX.wide : CENTRED_DESK_PX.base} />
    </main>
  );
}

/** Train, pause, reset, export and import; the generation's numbers. */
function TrainingCard({ sim }: { sim: LiteSim }) {
  const [training] = useDeepSubject($lite, "training");
  const [generation] = useDeepSubject($lite, "generation");
  const [history] = useDeepSubject($lite, "history");
  const [savedAt] = useDeepSubject($lite, "savedAt");
  const [kept] = useDeepSubject($lite, "best");
  // (the settings as a whole: a nested path goes stale when they are replaced)
  const [config] = useDeepSubject($lite, "config");
  const opponent = config.opponent;
  const [runFor] = useDeepSubject($lite, "runFor");
  const [runUntil] = useDeepSubject($lite, "runUntil");
  const [cores] = useDeepSubject($lite, "cores");
  const [coresMax] = useDeepSubject($lite, "coresMax");
  const runForId = useId();
  const coresId = useId();
  const file = useRef<HTMLInputElement>(null);
  const last = history.at(-1) ?? null;
  // the best the lead judged, or (just picked up, nothing judged yet) the one the save kept
  const best = last?.best ?? kept;
  return (
    <Card>
      <CardHeader>
        <CardTitle>Training</CardTitle>
        <CardDescription>
          {sim === "lite" ? "Lite Sim" : "Armata Sim"} · generation {generation}
          {last ? ` · ${Math.round(last.ms)} ms each` : ""}
          {savedAt ? ` · kept in this browser ${formatDistanceToNowStrict(savedAt, { addSuffix: true })}` : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Label htmlFor={runForId} className="font-normal">
            {training === "running" ? "Next time, train" : "Train"} for
          </Label>
          <div className="w-20">
            <NumberField id={runForId} value={runFor} step={10} min={0} onCommit={setLiteRunFor} />
          </div>
          <span>generations</span>
          <span className="text-xs text-muted-foreground">
            {training === "running"
              ? runUntil !== null
                ? `(this run pauses at generation ${runUntil})`
                : "(this run goes on until Pause)"
              : runFor === 0
                ? "(0: until Pause)"
                : `(to generation ${generation + runFor})`}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Label htmlFor={coresId} className="font-normal">
            on
          </Label>
          <div className="w-20">
            <NumberField id={coresId} value={cores} step={1} min={1} max={coresMax} onCommit={(value) => void setLiteCores(value)} />
          </div>
          <span>of this computer&apos;s {coresMax} cores</span>
          <span className="text-xs text-muted-foreground">(each plays its share of a generation&apos;s battles)</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {training === "running" ? (
            <Button onClick={pauseLiteTraining}>
              <Pause aria-hidden /> Pause
            </Button>
          ) : (
            <Button onClick={startLiteTraining}>
              <Play aria-hidden /> {training === "paused" || generation > 0 ? "Go on" : "Train"}
            </Button>
          )}
          <Button
            variant="outline"
            onClick={() => {
              if (window.confirm("Start every unit's network afresh? The chart starts again too.")) resetLiteTraining();
            }}
          >
            <RotateCcw aria-hidden /> Reset
          </Button>
          <Button variant="outline" onClick={() => void exportLite()}>
            <Download aria-hidden /> Export
          </Button>
          <Button variant="outline" onClick={() => file.current?.click()}>
            <Upload aria-hidden /> Import
          </Button>
          <input
            ref={file}
            type="file"
            accept="application/json,.json"
            className="hidden"
            aria-label="A training save to import"
            onChange={(event) => {
              const chosen = event.target.files?.[0];
              event.target.value = "";
              if (chosen) void importLite(chosen);
            }}
          />
        </div>
        <CoresProgress />
        {last ? (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm tabular-nums">
            <dt className="text-muted-foreground">Evaluation</dt>
            <dd>
              {last.evalReward.toFixed(1)} per unit · red: {evaluationLabel(opponent, config.pool)}
            </dd>
            <dt className="text-muted-foreground">Commander</dt>
            <dd>{(last.commanderReward ?? 0).toFixed(1)}</dd>
            <dt className="text-muted-foreground">Won</dt>
            <dd>
              {last.wins}/{last.maps} maps
              {last.judged !== undefined && <span className="text-muted-foreground"> · judged at generation {last.judged}</span>}
              {last.against && <PoolWins against={last.against} />}
            </dd>
            {best && (
              <>
                <dt className="text-muted-foreground">Best so far</dt>
                <dd>
                  {best.wins}/{best.maps} maps, generation {best.generation}
                  {last.reverted !== undefined && <span className="text-muted-foreground"> · back to its networks after a drop</span>}
                  {kept && kept.generation === best.generation && (
                    <button
                      type="button"
                      className="ml-2 text-xs text-muted-foreground underline"
                      title="Its networks are kept with these (in this browser, Export and the server's saves): put them back in place of these; the training goes on from them"
                      onClick={() => void backToLiteBest()}
                    >
                      Back to them
                    </button>
                  )}
                </dd>
              </>
            )}
            {last.trained && (
              <>
                <dt className="text-muted-foreground">Trained against</dt>
                <dd>
                  <PoolWins against={last.trained} label="This generation's training battles against each opponent of the pool, and those won" />
                </dd>
              </>
            )}
            <dt className="text-muted-foreground">Zones at the end</dt>
            <dd>
              {last.zonesBlue.toFixed(1)} blue · {last.zonesRed.toFixed(1)} red
            </dd>
            <dt className="text-muted-foreground">Units left</dt>
            <dd>
              {last.aliveBlue.toFixed(1)} blue · {last.aliveRed.toFixed(1)} red
            </dd>
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">
            {sim === "lite"
              ? "Train: each generation plays its battles on Lite Sim, one per core at a time (a 15-minute battle takes a core well under a second)."
              : "Train: each generation plays its battles in Armata's engine, one per core at a time (a 5-minute battle takes a core 5 to 15 s)."}
          </p>
        )}
        {last && <UnitTable slots={last.slots} />}
      </CardContent>
    </Card>
  );
}

function UnitTable({ slots }: { slots: { kind: SlotKind; reward: number }[] }) {
  return (
    <table className="w-full text-left text-xs tabular-nums">
      <caption className="mb-1 text-left text-muted-foreground">Each network&apos;s evaluation reward (every unit&apos;s own, and the commander&apos;s)</caption>
      <thead className="text-muted-foreground">
        <tr>
          <th className="pr-3 font-normal">Unit</th>
          <th className="font-normal">Reward</th>
        </tr>
      </thead>
      <tbody>
        {slots.map((slot, index) => {
          // #733: one network per kind (every unit bought of it plays it), then the commander's
          const kind = slot.kind === "commander" ? null : (KINDS[index] ?? null);
          return (
            <tr key={index}>
              <td className="pr-3">
                <span aria-hidden className="mr-1" style={{ color: SIDE_COLOR.blue }}>
                  {kind ? SHAPE[kind] : "★"}
                </span>
                {kind ? `${MACHINE[kind]}s (all of them)` : "Commander"}
              </td>
              <td>{slot.reward.toFixed(1)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** what a unit chose to do with its orders, in a word */
const DOING: Record<string, string> = { go: "going", engage: "engaging", hold: "holding", back: "falling back", ride: "boarding", cover: "taking cover" };

/**
 * #733: a unit's orders as its commander gave them (its kind's zone and stance) and what its network chose at its
 * last decision, for the units of a side the networks play.
 */
function orderMarkOf(frames: WatchFrame[], unit: FrameUnit, index: number): UnitOrderMark | null {
  const side = frames[index]?.sides[unit.side];
  const own = side?.units[unit.id];
  if (!side || !own) return null;
  const order = side.orders[KINDS.indexOf(own.kind)];
  if (!order) return null;
  const zone = side.zones[order.zone];
  const tone = order.stance > 0.2 ? "attack" : order.stance < -0.2 ? "survival" : "balanced";
  const zoneName = `${ZONE_NAMES[order.zone] ?? order.zone}${zone ? ` (${zone.id})` : ""}`;
  return { label: `→ ${zoneName} · ${tone} · ${DOING[own.intent] ?? own.intent}`, tone, goal: own.goal };
}

/** #733: each side's money and fills in the battle shown, at the frame shown. */
function LedgerTable({ ledgers }: { ledgers: WatchFrame["ledgers"] | undefined }) {
  if (!ledgers) return null;
  const sides = (["blue", "red"] as const).filter((side) => ledgers[side]);
  const rows: { label: string; value: (side: "blue" | "red") => number; hint: string }[] = [
    { label: "Received", value: (side) => ledgers[side]!.received, hint: "credits that came in: income, bounties, refunds" },
    { label: "Reimbursed", value: (side) => ledgers[side]!.reimbursed, hint: "of those, from units resold (Armata's refund)" },
    { label: "Spent", value: (side) => ledgers[side]!.spent, hint: "credits that went on purchases" },
    { label: "Credits now", value: (side) => ledgers[side]!.credits, hint: "what it has left" },
    { label: "Fills", value: (side) => ledgers[side]!.fills, hint: "units repaired or rearmed (each time one's health or ammunition starts to rise)" },
  ];
  return (
    <table className="w-full text-left text-sm tabular-nums" aria-label="Each side's money and fills">
      <thead className="text-muted-foreground">
        <tr>
          <th className="pr-3 font-normal" />
          {sides.map((side) => (
            <th key={side} className="pr-3 font-medium" style={{ color: SIDE_COLOR[side] }}>
              {side === "blue" ? "West" : "East"}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.label} title={row.hint}>
            <td className="pr-3 text-muted-foreground">{row.label}</td>
            {sides.map((side) => (
              <td key={side} className="pr-3">
                {row.value(side).toLocaleString("en")}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function WatchCard() {
  const [watch] = useDeepSubject($lite, "watch");
  const [against] = useDeepSubject($lite, "against");
  const [west] = useDeepSubject($lite, "west");
  const [opponent] = useDeepSubject($lite, "config/opponent");
  const [difficulty] = useDeepSubject($lite, "config/difficulty");
  // (the whole config: a nested path goes stale when the config is replaced)
  const [{ sim }] = useDeepSubject($lite, "config");
  // the frames so far, a new array as more come ($lite.watch.frames counts them: this card redraws then)
  const frames = liteWatchFrames().slice();
  const kills = liteWatchKills().slice();
  const scene = watch.ready ? liteWatchScene() : null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>The battle</CardTitle>
        <CardDescription>
          The networks as they were when it began, on this page&apos;s simulator (a worker of its own plays it as fast as it can; the
          replay follows). When the replay reaches its end, its summary shows for a moment (hover it to keep it), then the next map
          starts with the latest networks.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {watch.problem ? (
          <p role="alert" className="text-sm text-destructive">
            {watch.problem}
          </p>
        ) : scene && (watch.frames > 0 || watch.over) ? (
          <BattleReplay
            key={watch.battle}
            scene={scene}
            frames={frames}
            live={!watch.over}
            kills={kills}
            orders={(unit, index) => orderMarkOf(frames, unit, index)}
            // the next battle, with the networks as they are by then, a moment after this one's end
            onEnd={() => liteWatchEnded(watch.battle)}
            aside={(index) => <LedgerTable ledgers={frames[index]?.ledgers} />}
            onFrame={(index) => setLiteWatchShown(frames[index]?.fightingS ?? 0)}
            summary={() => {
              const data = battleSummaryOf(frames, scene);
              return data ? <BattleSummary data={data} /> : null;
            }}
          />
        ) : (
          <BattleLoading step={watch.loading} since={watch.loadingSince} mapSeed={watch.mapSeed} sim={sim} />
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => newLiteWatchBattle(false)}>
            <RotateCcw aria-hidden /> Again
          </Button>
          <Button size="sm" variant="outline" onClick={() => newLiteWatchBattle(true)}>
            <SkipForward aria-hidden /> Next map
          </Button>
          <WestSelect />
          <AgainstSelect />
          <span className="ml-auto text-sm text-muted-foreground tabular-nums">
            Map {watch.mapSeed} · {west.saveId ? `West: “${west.name ?? "a save"}”` : `generation ${watch.generation}'s networks`} · {clock(watch.time)} / {clock(watch.duration)}
            {watch.over ? (watch.cut !== null ? ` · cut at ${clock(watch.cut)} (the Battle length in Training)` : " · over") : ""}
          </span>
        </div>
        <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm tabular-nums">
          <div className="flex gap-1.5">
            <dt className="text-muted-foreground">Score</dt>
            <dd>
              <span style={{ color: SIDE_COLOR.blue }}>■</span> {Math.round(watch.score.blue)} · <span style={{ color: SIDE_COLOR.red }}>■</span>{" "}
              {Math.round(watch.score.red)}
            </dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="text-muted-foreground">Zones</dt>
            <dd className="flex gap-1">
              {watch.zones.map((zone, index) => (
                <span key={index} className="rounded border px-1.5 text-xs" style={zone ? { borderColor: SIDE_COLOR[zone], color: SIDE_COLOR[zone] } : undefined}>
                  {zone ?? "free"}
                </span>
              ))}
            </dd>
          </div>
          <div className="flex gap-1.5">
            <dt className="text-muted-foreground">Units on the field</dt>
            <dd>
              {watch.alive.blue} blue · {watch.alive.red} red
            </dd>
          </div>
          {watch.credits && (
            <div className="flex gap-1.5">
              <dt className="text-muted-foreground">Credits</dt>
              <dd>
                {watch.credits.blue} blue ({watch.bought.blue} bought)
              </dd>
            </div>
          )}
        </dl>
        <p className="text-xs text-muted-foreground">
          Under each unit the networks play: its commander&apos;s order for its kind (the zone, left to right as its side faces
          the enemy, and the stance: attack orange, survival green, balanced grey), what it&apos;s doing about it, and a dotted line to
          its spot in the zone. Blue: West, {westLabel(west, watch.generation)}. Red: East, {againstLabel(against, opponent)}
          {against.choice === "training" && opponent === "scripted" ? ` (${difficulty})` : ""}.
        </p>
      </CardContent>
    </Card>
  );
}

/** #733: one side of the rewards (each unit's, or the commander's): its own widget. */
function RewardsCard({ who }: { who: "unit" | "commander" }) {
  const [rewards] = useDeepSubject($lite, "rewards");
  // what the knob pointed at or focused pays for (its hint, read out below the knobs)
  const [about, setAbout] = useState<(typeof REWARDS)[number] | null>(null);
  // #733, the unit rewards: every kind alike ("all"), or one kind's own (its overrides of the shared weights)
  const [kind, setKind] = useState<UnitKind | "all">("all");
  const own = kind === "all" ? null : (rewards.byKind?.[kind] ?? {});
  const overridden = (each: UnitKind) => Object.keys(rewards.byKind?.[each] ?? {}).length > 0;
  const shown = REWARDS.filter((reward) => reward.who === who && (kind === "all" || appliesTo(reward.key as UnitRewardKey, kind)));
  const valueOf = (key: RewardKey) => (own && key in own ? own[key as UnitRewardKey]! : rewards[key]);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{who === "unit" ? "Unit rewards" : "Commander rewards"}</CardTitle>
        <CardDescription>
          {who === "unit"
            ? "What each unit's network is paid for, from the next generation on: every kind alike, or a kind's own (marked; on a kind, double-click goes back to the shared weight)."
            : "What the commander's network is paid for, from the next generation on: it gives every kind a zone and a stance, and buys the army."}{" "}
          Turn a knob (drag, arrows, or click its value to type one; double-click: its default); below zero, a reward becomes a penalty.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {who === "unit" && (
          <div className="flex flex-wrap items-end gap-3">
            <Segmented
              label="For"
              value={kind}
              options={[{ value: "all" as const, label: "All kinds" }, ...KINDS.map((each) => ({ value: each, label: `${KIND_LABEL[each]}${overridden(each) ? " •" : ""}` }))]}
              onChange={setKind}
              hint="Every kind alike, or one kind's own rewards (• : a kind with some of its own)"
            />
            {kind !== "all" && overridden(kind) && (
              <Button size="sm" variant="outline" onClick={() => clearLiteKindRewards(kind)}>
                <RotateCcw aria-hidden /> {KIND_LABEL[kind]}: the shared weights
              </Button>
            )}
          </div>
        )}
        <fieldset className="flex flex-col gap-2">
          <legend className="sr-only">{who === "unit" ? "Each unit's rewards" : "The commander's rewards"}</legend>
          <div className="flex flex-wrap gap-x-1 gap-y-3">
              {shown.map((reward) => (
                <div key={reward.key} onPointerEnter={() => setAbout(reward)} onFocus={() => setAbout(reward)}>
                  <Knob
                    label={reward.label}
                    hint={reward.hint}
                    marked={!!own && reward.key in own}
                    value={valueOf(reward.key)}
                    scale={rewardScale(DEFAULT_REWARDS[reward.key], Math.max(Math.abs(valueOf(reward.key)), Math.abs(rewards[reward.key])))}
                    // a kind's knob: back to the shared weight; else the default
                    defaultValue={kind === "all" ? DEFAULT_REWARDS[reward.key] : rewards[reward.key]}
                    bipolar
                    onCommit={(value) =>
                      kind === "all" ? updateLiteRewards({ [reward.key]: value }) : setLiteKindReward(kind, reward.key as UnitRewardKey, value)
                    }
                  />
                </div>
              ))}
          </div>
        </fieldset>
        <p className="min-h-10 text-xs text-muted-foreground" aria-live="polite">
          {about ? (
            <>
              <span className="font-medium text-foreground">{about.label}</span>
              {kind === "all" ? (
                <>
                  {" "}
                  (now {knobLabel(rewards[about.key])}, default {knobLabel(DEFAULT_REWARDS[about.key])})
                </>
              ) : (
                <>
                  {" "}
                  ({KIND_LABEL[kind]}: {knobLabel(valueOf(about.key))}
                  {own && about.key in own ? `, its own; shared ${knobLabel(rewards[about.key])}` : ", the shared weight"})
                </>
              )}
              : {about.hint}
            </>
          ) : (
            "Point at a knob for what it pays."
          )}
        </p>
      </CardContent>
    </Card>
  );
}

function SettingsCard() {
  const [config] = useDeepSubject($lite, "config");
  const id = useId();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Settings</CardTitle>
        <CardDescription>A new hidden size starts every network afresh; the rest applies from the next generation.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <div className="flex flex-wrap gap-x-1 gap-y-3">
          <Knob
            label="Battles / gen."
            hint="Battles each generation plays (pairs of opposite nudges to the networks)"
            value={config.population}
            scale={{ min: 2, max: 120, step: 2 }}
            defaultValue={DEFAULT_CONFIG.population}
            onCommit={(value) => updateLiteConfig({ population: value })}
          />
          <Knob
            label="Noise σ"
            hint="How far each battle's networks are nudged from the training's"
            value={config.sigma}
            scale={{ min: 0.005, max: 1, log: true }}
            defaultValue={DEFAULT_CONFIG.sigma}
            onCommit={(value) => updateLiteConfig({ sigma: value })}
          />
          <Knob
            label="Learning rate"
            hint="How far each generation moves the networks towards the nudges that paid"
            value={config.learningRate}
            scale={{ min: 0.001, max: 0.3, log: true }}
            defaultValue={DEFAULT_CONFIG.learningRate}
            onCommit={(value) => updateLiteConfig({ learningRate: value })}
          />
          <Knob
            label="Battle"
            unit="s"
            hint="Seconds of fighting, after Armata's minute of preparation; a battle still going then is cut (Armata's own goes on until a side's score reaches 1000: 30 min holding a majority all along, longer when the lead changes hands). The networks read the time as a share of it: a new length rescales that"
            value={config.duration}
            scale={{ min: 60, max: LITE_DURATION_MAX, step: 30 }}
            defaultValue={DEFAULT_CONFIG.duration}
            onCommit={(value) => updateLiteConfig({ duration: value })}
          />
          {!config.sameMap && (
            <Knob
              label="Maps"
              hint="Training draws each pair of battles from maps 1 to this; each map is made once by the server and kept by the tab"
              value={config.maps}
              scale={{ min: 1, max: 32, step: 1 }}
              defaultValue={DEFAULT_CONFIG.maps}
              onCommit={(value) => updateLiteConfig({ maps: value })}
            />
          )}
          <Knob
            label="Judged every"
            unit="gen."
            hint="Generations between evaluations (a run's last is always judged); the generations between show the last one. Fewer evaluations leave more of the cores to training"
            value={config.evalEvery}
            scale={{ min: 1, max: LITE_EVAL_EVERY_MAX, step: 1 }}
            defaultValue={DEFAULT_CONFIG.evalEvery}
            onCommit={(value) => updateLiteConfig({ evalEvery: value })}
          />
          {!config.sameMap && (
            <Knob
              label="Judged on"
              unit="maps"
              hint={`The evaluation's maps (from 101 on, 104 left out: the same map as 103), against each of East's: more maps, less luck in its count (3 maps: a win more or less is a third)`}
              value={config.evalMaps}
              scale={{ min: 1, max: EVAL_SEEDS.length, step: 1 }}
              defaultValue={DEFAULT_CONFIG.evalMaps}
              onCommit={(value) => updateLiteConfig({ evalMaps: value })}
            />
          )}
          {config.opponent === "self" && (
            <Knob
              label="East's copy every"
              unit="gen."
              hint="East plays a frozen copy of West's networks, taken afresh this often; the evaluation stays against Armata's AI"
              value={config.selfEvery}
              scale={{ min: 1, max: 200, step: 1 }}
              defaultValue={DEFAULT_CONFIG.selfEvery}
              onCommit={(value) => updateLiteConfig({ selfEvery: value })}
            />
          )}
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-3">
          <Segmented
            label="Hidden layer"
            hint="Neurons in each network's hidden layer: a new size starts every network afresh"
            value={config.hidden}
            options={HIDDEN_SIZES.map((size) => ({ value: size, label: String(size) }))}
            onChange={(hidden) => updateLiteConfig({ hidden })}
          />
          <Segmented
            label="Opponent"
            hint="East in training: Armata's built-in AI, a frozen copy of West's networks, the Sentinel (#772: fixed rules of ours, the same battle every time), or a pool of them and of networks kept on the server (each pair of networks plays one in turn: more than one way of fighting to answer)"
            value={config.opponent === "self" || config.opponent === "sentinel" || config.opponent === "pool" ? config.opponent : "scripted"}
            options={[
              { value: "scripted", label: "Armata's AI" },
              { value: "self", label: "Self-play" },
              { value: "sentinel", label: "Sentinel" },
              { value: "pool", label: "Pool" },
            ]}
            onChange={(opponent) => updateLiteConfig({ opponent })}
          />
          {config.opponent === "pool" && <PoolPicker />}
          <FocusPicker />
          <DrillPicker />
          <Segmented
            label="Armata's AI"
            value={config.difficulty}
            options={[
              { value: "easy", label: "Easy" },
              { value: "medium", label: "Medium" },
              { value: "hard", label: "Hard" },
            ]}
            onChange={(difficulty) => updateLiteConfig({ difficulty })}
          />
          <Segmented
            label="Map size"
            hint="Armata's map: small (1.8 km, 3 zones), medium (2.4 km, 5), large (3 km, 7); the commander plays the three zones nearest its entry"
            value={config.mapSize}
            options={[
              { value: "small", label: "Small" },
              { value: "medium", label: "Medium" },
              { value: "large", label: "Large" },
            ]}
            onChange={(mapSize) => updateLiteConfig({ mapSize })}
          />
          <Segmented
            label="Zones per kind"
            hint="One: each kind's units all go to its highest-scored zone. Split: they're shared across the zones by the commander's zone scores (each unit keeps its zone while it has room)"
            value={config.zones}
            options={[
              { value: "one", label: "One" },
              { value: "split", label: "Split" },
            ]}
            onChange={(zones) => updateLiteConfig({ zones })}
          />
          <Segmented
            label="East's income"
            hint="Armata gives its built-in AI more income: +30 % on medium, +60 % on hard. Equal: the same as West's"
            value={config.funding}
            options={[
              { value: "armata", label: "AI bonus" },
              { value: "equal", label: "Equal" },
            ]}
            onChange={(funding) => updateLiteConfig({ funding })}
          />
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label
            className="flex items-center gap-2 text-sm"
            title={`The best evaluation so far is kept with its networks; one ${Math.round(REVERT_DROP * 100)} % of its maps below it goes back to them (a different evaluation starts the best over)`}
          >
            <input type="checkbox" checked={config.keepBest} onChange={(event) => updateLiteConfig({ keepBest: event.target.checked })} />
            Go back to the best networks on a drop
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={config.sameMap} onChange={(event) => updateLiteConfig({ sameMap: event.target.checked })} />
            Train on one map
          </label>
          {config.sameMap && (
            <div className="flex w-28 flex-col gap-1">
              <Label htmlFor={`${id}-map`}>Map</Label>
              <NumberField id={`${id}-map`} value={config.mapSeed} step={1} min={0} onCommit={(value) => updateLiteConfig({ mapSeed: value })} />
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Armata&apos;s own rules: a minute of preparation, 1,000 credits to start and 200 a minute (less as the army grows, more
            when behind), 30 units a side at most, fog of war. West&apos;s commander buys every unit; each pair of battles plays one of
            the training maps, and the evaluation plays the networks as they are on maps from 101 on (a pool&apos;s: against its
            Armata&apos;s AI and Sentinel, the saves only when it holds nothing else).
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
