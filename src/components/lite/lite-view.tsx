"use client";

import { useEffect, useId, useRef } from "react";
import Link from "next/link";
import { useDeepSubject } from "subjecto/react";
import { formatDistanceToNowStrict } from "date-fns";
import { Download, Pause, Play, RotateCcw, SkipForward, Upload, PanelTopClose, Volume2, VolumeX } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Battlefield, SIDE_COLOR } from "@/components/lite/battlefield";
import { LiteChart } from "@/components/lite/lite-chart";
import { NetworkCard } from "@/components/lite/network-card";
import { AgainstSelect, againstLabel } from "@/components/lite/against-select";
import { OrdersCard } from "@/components/lite/orders-card";
import { SavedCard } from "@/components/lite/saved-card";
import { LitePanel } from "@/components/lite/lite-panel";
import { NumberField } from "@/components/lite/number-field";
import { UnitsCard } from "@/components/lite/units-card";
import { dockAllLitePanels, readLiteLayout } from "@/store/actions/lite-layout";
import type { LitePanelId } from "@/store/types";
import { BridgeCard } from "@/components/lab/bridge-card";
import { $lite } from "@/store/subjects";
import { loadCurrentUser } from "@/store/actions/auth";
import {
  closeLite,
  exportLite,
  importLite,
  newLiteWatchBattle,
  openLite,
  pauseLiteTraining,
  resetLiteTraining,
  setLiteBlueView,
  setLiteShowOrders,
  setLiteSound,
  setLiteWatchPlaying,
  setLiteCores,
  setLiteEngine,
  setLiteRunFor,
  setLiteWatchSpeed,
  startLiteTraining,
  updateLiteConfig,
  updateLiteRewards,
} from "@/store/actions/lite";
import { HIDDEN_SIZES } from "@/lib/lite/brain";
import type { RewardWeights } from "@/lib/lite/sim";
import type { SlotKind } from "@/lib/lite/trainer";
import { ARMY, KIND_LABEL, KINDS, type UnitKind } from "@/lib/lite/units";

/**
 * #469, /lite: a toy Armata to try ideas on in seconds, all in this browser. Blue's units each learn their own
 * network (evolution strategies, in a Web Worker); red plays plain rules. One layout for every screen: the battle
 * and the training side by side from lg, one above the other on a phone.
 */

const SPEEDS = [1, 4, 16] as const;

const REWARDS: { key: keyof RewardWeights; label: string; hint: string; who: "unit" | "commander" }[] = [
  { key: "damage", label: "Damage", hint: "per 100 hp done to enemies (friends: minus); ×1.5 on attack orders, ×0.5 on survival", who: "unit" },
  { key: "kill", label: "Kill", hint: "each enemy it finishes (shared by who hit it); weighted by the stance as damage", who: "unit" },
  { key: "death", label: "Death", hint: "once, when it's destroyed; ×0.5 on attack orders, ×1.5 on survival", who: "unit" },
  { key: "follow", label: "Following orders", hint: "per metre closer, along its way, to the zone its commander sends it to", who: "unit" },
  { key: "seeOne", label: "Seeing one enemy", hint: "per second it sees exactly one enemy itself", who: "unit" },
  { key: "seeMany", label: "Seeing more", hint: "per second, for each enemy it sees beyond the first (negative: discouraged)", who: "unit" },
  { key: "steady", label: "Artillery steady", hint: "artillery: per second it stands still with a target its side sees in range", who: "unit" },
  { key: "teamKill", label: "Enemy destroyed", hint: "each enemy unit lost, whoever got it", who: "commander" },
  { key: "teamLoss", label: "Unit lost", hint: "each of its own lost", who: "commander" },
  { key: "teamZone", label: "Zone held", hint: "per second, for each zone blue holds", who: "commander" },
];

const SHAPE: Record<UnitKind, string> = { infantry: "●", tank: "■", helicopter: "▲", transport: "▬", artillery: "⬢" };

const clock = (seconds: number) => {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

const selectClass = "h-8 w-full rounded-lg border bg-background px-2 text-sm";

export function LiteView() {
  const [training] = useDeepSubject($lite, "training");
  const [generation] = useDeepSubject($lite, "generation");
  const [history] = useDeepSubject($lite, "history");
  const [notice] = useDeepSubject($lite, "notice");
  const [error] = useDeepSubject($lite, "error");
  const [savedAt] = useDeepSubject($lite, "savedAt");
  const [against] = useDeepSubject($lite, "against");
  const [runFor] = useDeepSubject($lite, "runFor");
  const [runUntil] = useDeepSubject($lite, "runUntil");
  const runForId = useId();
  const coresId = useId();
  const [cores] = useDeepSubject($lite, "cores");
  const [coresMax] = useDeepSubject($lite, "coresMax");
  const [layout] = useDeepSubject($lite, "layout");
  const docked = (id: LitePanelId) => !layout[id];
  const anyFloating = Object.keys(layout).length > 0;

  useEffect(() => {
    void loadCurrentUser();
    readLiteLayout();
    openLite();
    return () => closeLite();
  }, []);

  const last = history.at(-1) ?? null;
  const file = useRef<HTMLInputElement>(null);

  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-6 sm:px-6 2xl:max-w-[1600px]">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Lite</h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            West against East on a 2 km field with hills, all in this browser: three zones, ten village blocks, five kinds of unit per army (an M1A2 against a T-90M, a Bradley against a BMP-3, an Apache against a Ka-52, a Paladin against a Msta, Javelins against RPGs). Blue&apos;s commander
            network sends each kind of unit to a zone, to attack or to survive; each unit finds its way there and fights with its own
            small network, paid above all for kills; red plays plain rules. Not Armata&apos;s
            engine: for that, the{" "}
            <Link href="/lab" className="underline">
              Lab
            </Link>
            .
          </p>
          <p className="hidden text-xs text-muted-foreground lg:block">
            Each card floats with its corner button: drag it by its title bar, resize it by its bottom-right corner; this browser
            remembers where.
          </p>
        </div>
        {anyFloating && (
          <Button variant="outline" size="sm" className="hidden lg:inline-flex" onClick={dockAllLitePanels}>
            <PanelTopClose aria-hidden /> Dock all
          </Button>
        )}
      </div>

      {(error || notice) && (
        <p role={error ? "alert" : "status"} className={cn("text-sm", error ? "text-destructive" : "text-muted-foreground")}>
          {error ?? notice}
        </p>
      )}

      {/* docked cards in 6 columns from lg: pairs side by side, a card whose partner floats takes the whole row */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-6">
        <LitePanel id="battle" title="The battle" className={docked("training") ? "lg:col-span-4" : "lg:col-span-6"}>
          <WatchCard />
        </LitePanel>

        <LitePanel id="training" title="Training" className={docked("battle") ? "lg:col-span-2" : "lg:col-span-6"}>
          <Card>
            <CardHeader>
              <CardTitle>Training</CardTitle>
              <CardDescription>
                Generation {generation}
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
                <span>
                  of this computer&apos;s {coresMax} cores
                </span>
                <span className="text-xs text-muted-foreground">(each plays its share of a generation&apos;s battles)</span>
              </div>
              <EngineField />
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
                  aria-label="A lite save to import"
                  onChange={(event) => {
                    const chosen = event.target.files?.[0];
                    event.target.value = "";
                    if (chosen) void importLite(chosen);
                  }}
                />
              </div>
              {last ? (
                <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm tabular-nums">
                  <dt className="text-muted-foreground">Evaluation</dt>
                  <dd>
                    {last.evalReward.toFixed(1)} per unit · red: {againstLabel(against, "scripted")}
                  </dd>
                  <dt className="text-muted-foreground">Commander</dt>
                  <dd>{(last.commanderReward ?? 0).toFixed(1)}</dd>
                  <dt className="text-muted-foreground">Won</dt>
                  <dd>
                    {last.wins}/{last.maps} maps
                  </dd>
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
                <p className="text-sm text-muted-foreground">Train: every generation plays its battles in a few hundred milliseconds.</p>
              )}
              {last && <UnitTable slots={last.slots} />}
            </CardContent>
          </Card>
        </LitePanel>

        <LitePanel id="network" title="The network" className="lg:col-span-6">
          <NetworkCard />
        </LitePanel>
        <LitePanel id="orders" title="Orders" className="lg:col-span-6">
          <OrdersCard />
        </LitePanel>
        <LitePanel id="saved" title="Saved on the server" className="lg:col-span-6">
          <SavedCard />
        </LitePanel>

        <LitePanel id="progress" title="Progress" className="lg:col-span-6">
          <Card>
            <CardHeader>
              <CardTitle>Progress</CardTitle>
              <CardDescription>
                The evaluation is the networks as they are, on the same maps every generation, against red as chosen on the battle
                card (&quot;Red plays&quot;; a new choice moves the line); the mean is that generation&apos;s battles (each unit&apos;s weights nudged).
              </CardDescription>
            </CardHeader>
            <CardContent>
              <LiteChart history={history} />
            </CardContent>
          </Card>
        </LitePanel>

        <LitePanel id="rewards" title="Rewards" className={docked("settings") ? "lg:col-span-3" : "lg:col-span-6"}>
          <RewardsCard />
        </LitePanel>
        <LitePanel id="settings" title="Settings" className={docked("rewards") ? "lg:col-span-3" : "lg:col-span-6"}>
          <SettingsCard />
        </LitePanel>

        <LitePanel id="units" title="Units" className="lg:col-span-6">
          <UnitsCard />
        </LitePanel>

        <LitePanel id="bridge" title="Bridge" className="lg:col-span-6">
          <BridgeCard
            description={
              <>
                Let an agent (Claude, on the server) train these networks on this computer: it reads the training, changes its
                settings, starts and pauses it. Its steps show in the floating bridge window. One pairing serves the Lab too.
              </>
            }
          />
        </LitePanel>
      </div>
    </main>
  );
}

/** #470: where the battles are played: the GPU (WebGPU, all of a generation's at once) or the CPU's cores. */
function EngineField() {
  const id = useId();
  const [engine] = useDeepSubject($lite, "engine");
  const [active] = useDeepSubject($lite, "engineActive");
  const [label] = useDeepSubject($lite, "engineLabel");
  const [note] = useDeepSubject($lite, "engineNote");
  const [gpuAvailable] = useDeepSubject($lite, "gpuAvailable");
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Label htmlFor={id} className="font-normal">
        Battles played on
      </Label>
      <select id={id} className="h-8 rounded-lg border bg-background px-2 text-sm" value={engine} onChange={(event) => void setLiteEngine(event.target.value as "gpu" | "cpu")}>
        <option value="gpu" disabled={!gpuAvailable}>
          the GPU (WebGPU){gpuAvailable ? "" : ": not in this browser"}
        </option>
        <option value="cpu">the CPU&apos;s cores</option>
      </select>
      <span className="text-xs text-muted-foreground" aria-live="polite">
        {note ?? (engine === "gpu" ? (active === "gpu" ? `on ${label ?? "the GPU"}: a generation's battles all at once` : "starting the GPU…") : "")}
      </span>
    </div>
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
          // a reinforcement network: its kind is its place among them (#470)
          const reserve = slot.kind === "reserve" ? KINDS[index - slots.findIndex((other) => other.kind === "reserve")]! : null;
          const kind = slot.kind === "commander" ? null : (reserve ?? (slot.kind as UnitKind));
          return (
          <tr key={index}>
            <td className="pr-3">
              <span aria-hidden className="mr-1" style={{ color: SIDE_COLOR.blue }}>
                {kind ? SHAPE[kind] : "★"}
              </span>
              {!kind ? "Commander" : reserve ? `${ARMY.blue[kind].name.split(" (")[0]}s bought` : `${ARMY.blue[kind].name} ${slots.slice(0, index).filter((other) => other.kind === slot.kind).length + 1}`}
            </td>
            <td>{slot.reward.toFixed(1)}</td>
          </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function WatchCard() {
  const [watch] = useDeepSubject($lite, "watch");
  const [against] = useDeepSubject($lite, "against");
  const [opponent] = useDeepSubject($lite, "config/opponent");
  const [fog] = useDeepSubject($lite, "config/fog");
  const label = `The battle on map ${watch.mapSeed} at ${clock(watch.time)}: zones held ${watch.zones.filter((zone) => zone === "blue").length} blue, ${watch.zones.filter((zone) => zone === "red").length} red; ${watch.alive.blue} blue and ${watch.alive.red} red units left`;
  return (
    <Card>
      <CardHeader>
        <CardTitle>The battle</CardTitle>
        <CardDescription>The networks as they were when it began; the next battle takes the latest. Drag to turn, scroll to zoom, double-click a unit to follow it (the ground: the whole field).</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Battlefield label={label} />
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setLiteWatchPlaying(!watch.playing)} aria-label={watch.playing ? "Pause the battle" : "Play the battle"}>
            {watch.playing ? <Pause aria-hidden /> : <Play aria-hidden />}
          </Button>
          <div role="group" aria-label="Speed" className="inline-flex rounded-lg border p-0.5">
            {SPEEDS.map((speed) => (
              <button
                key={speed}
                type="button"
                aria-pressed={watch.speed === speed}
                onClick={() => setLiteWatchSpeed(speed)}
                className={cn("rounded-md px-2 py-0.5 text-xs font-medium tabular-nums", watch.speed === speed ? "bg-primary text-primary-foreground" : "hover:bg-muted")}
              >
                {speed}×
              </button>
            ))}
          </div>
          <Button size="sm" variant="outline" onClick={() => newLiteWatchBattle(false)}>
            <RotateCcw aria-hidden /> Again
          </Button>
          <Button size="sm" variant="outline" onClick={() => newLiteWatchBattle(true)}>
            <SkipForward aria-hidden /> Next map
          </Button>
          <AgainstSelect />
          <Button
            size="sm"
            variant="outline"
            aria-pressed={watch.sound}
            title={watch.sound ? "Sound on (firing, explosions): click to mute" : "Sound off: click to hear the battle"}
            onClick={() => setLiteSound(!watch.sound)}
          >
            {watch.sound ? <Volume2 aria-hidden /> : <VolumeX aria-hidden />} Sound
          </Button>
          <label className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={watch.blueView} onChange={(event) => setLiteBlueView(event.target.checked)} />
            What blue sees
          </label>
          <label className="flex items-center gap-1.5 text-sm">
            <input type="checkbox" checked={watch.showOrders} onChange={(event) => setLiteShowOrders(event.target.checked)} />
            Orders over the units
          </label>
          <span className="ml-auto text-sm text-muted-foreground tabular-nums">
            Map {watch.mapSeed} · {clock(watch.time)} / {clock(watch.duration)}
            {watch.over ? " · over" : ""}
          </span>
        </div>
        <dl className="flex flex-wrap gap-x-5 gap-y-1 text-sm tabular-nums">
          <div className="flex gap-1.5">
            <dt className="text-muted-foreground">Held</dt>
            <dd>
              <span style={{ color: SIDE_COLOR.blue }}>■</span> {Math.round(watch.score.blue)} s · <span style={{ color: SIDE_COLOR.red }}>■</span>{" "}
              {Math.round(watch.score.red)} s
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
            <dt className="text-muted-foreground">Units left</dt>
            <dd>
              {watch.alive.blue} blue{opponent !== "none" ? ` · ${watch.alive.red} red` : ""}
            </dd>
          </div>
          {watch.credits && (
            <div className="flex gap-1.5">
              <dt className="text-muted-foreground">Credits</dt>
              <dd>
                {watch.credits.blue} blue ({watch.bought.blue} bought){opponent !== "none" ? ` · ${watch.credits.red} red (${watch.bought.red} bought)` : ""}
              </dd>
            </div>
          )}
        </dl>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Legend">
          {KINDS.map((kind) => (
            <li key={kind}>
              <span aria-hidden className="mr-1 text-foreground">
                {SHAPE[kind]}
              </span>
              {KIND_LABEL[kind]} ({ARMY.blue[kind].name.split(" (")[0]} · {ARMY.red[kind].name.split(" (")[0]})
            </li>
          ))}
          <li>
            <span aria-hidden style={{ color: SIDE_COLOR.blue }}>
              ■
            </span>{" "}
            blue: West, the networks
          </li>
          <li>
            <span aria-hidden style={{ color: SIDE_COLOR.red }}>
              ■
            </span>{" "}
            red: East, {againstLabel(against, opponent)}
          </li>
          <li>grey: hurt, then wrecked; lines: shots and missiles as they land; rings: shells</li>
          <li>
            over each unit: its life <span aria-hidden className="inline-block h-1.5 w-4 rounded-sm bg-[#5fd16a] align-middle" /> (red when
            low), its ammunition <span aria-hidden className="inline-block h-1.5 w-4 rounded-sm bg-[#f5c542] align-middle" /> (missiles, shells,
            rounds), and each hit&apos;s damage rising (&quot;−35&quot;)
          </li>
          {watch.blueView && (
            <li>
              <span aria-hidden className="mr-1 inline-block size-2.5 rounded-sm bg-[#5aa0f0]/60" />
              ground blue&apos;s units see from where they stand (the hills and blocks hide the rest),{" "}
              <span aria-hidden className="mr-1 inline-block size-2.5 rounded-sm bg-[#f5c542]/70" />
              the shown unit&apos;s{fog ? "; red units none of them sees aren't drawn" : ""}
            </li>
          )}
        </ul>
      </CardContent>
    </Card>
  );
}

function RewardsCard() {
  const [rewards] = useDeepSubject($lite, "rewards");
  const id = useId();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Rewards</CardTitle>
        <CardDescription>
          What each unit and the commander are paid for, from the next generation on. The commander gives every kind of unit a zone and a
          stance (attack or survival); the units find their way there themselves.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {(["unit", "commander"] as const).map((who) => (
          <fieldset key={who} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-medium">{who === "unit" ? "Each unit" : "The commander"}</legend>
            {REWARDS.filter((reward) => reward.who === who).map((reward) => (
              <div key={reward.key} className="flex flex-col gap-1">
                <Label htmlFor={`${id}-${reward.key}`}>{reward.label}</Label>
                <NumberField id={`${id}-${reward.key}`} value={rewards[reward.key]} step={0.1} onCommit={(value) => updateLiteRewards({ [reward.key]: value })} />
                <p className="text-xs text-muted-foreground">{reward.hint}</p>
              </div>
            ))}
          </fieldset>
        ))}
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
        <CardDescription>A new hidden size starts every network afresh; a new roster keeps the units that still have a place.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <fieldset className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <legend className="mb-2 text-sm font-medium">West&apos;s units (East fields the same kinds, its own machines)</legend>
          {KINDS.map((kind) => (
            <div key={kind} className="flex flex-col gap-1">
              <Label htmlFor={`${id}-${kind}`} title={`${ARMY.blue[kind].name} against ${ARMY.red[kind].name}`}>
                {KIND_LABEL[kind]}
              </Label>
              <NumberField id={`${id}-${kind}`} value={config.blue[kind]} step={1} min={0} max={24} onCommit={(value) => updateLiteConfig({ blue: { [kind]: value } })} />
            </div>
          ))}
        </fieldset>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-population`}>Battles / generation</Label>
            <NumberField id={`${id}-population`} value={config.population} step={2} min={2} max={200} onCommit={(value) => updateLiteConfig({ population: value })} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-sigma`}>Noise σ</Label>
            <NumberField id={`${id}-sigma`} value={config.sigma} step={0.01} min={0.001} max={2} onCommit={(value) => updateLiteConfig({ sigma: value })} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-lr`}>Learning rate</Label>
            <NumberField id={`${id}-lr`} value={config.learningRate} step={0.005} min={0.0001} max={1} onCommit={(value) => updateLiteConfig({ learningRate: value })} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-duration`}>Battle (s)</Label>
            <NumberField id={`${id}-duration`} value={config.duration} step={10} min={10} max={600} onCommit={(value) => updateLiteConfig({ duration: value })} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-hidden`}>Hidden layer</Label>
            <select id={`${id}-hidden`} className={selectClass} value={config.hidden} onChange={(event) => updateLiteConfig({ hidden: Number(event.target.value) })}>
              {HIDDEN_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size} neurons
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-opponent`}>Opponent</Label>
            <select
              id={`${id}-opponent`}
              className={selectClass}
              value={config.opponent}
              onChange={(event) => updateLiteConfig({ opponent: event.target.value === "none" ? "none" : event.target.value === "self" ? "self" : "scripted" })}
            >
              <option value="scripted">Red, plain rules</option>
              <option value="self">Red, self-play (these networks)</option>
              <option value="none">None (the field alone)</option>
            </select>
          </div>
          {config.opponent === "self" && (
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-self-every`} title="Red plays a frozen copy of blue's networks, taken afresh this often; the test battles stay against red's rules">
                Red&apos;s copy every (generations)
              </Label>
              <NumberField id={`${id}-self-every`} value={config.selfEvery} step={5} min={1} max={1000} onCommit={(value) => updateLiteConfig({ selfEvery: value })} />
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={config.fog} onChange={(event) => updateLiteConfig({ fog: event.target.checked })} />
            Fog of war
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={config.economy} onChange={(event) => updateLiteConfig({ economy: event.target.checked })} />
            Credits (buy reinforcements)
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
            Fog of war: each side knows only what its units see, from their sights (a vehicle made out from 1.2 km for East&apos;s
            squads to 8 km for the Apache, a squad much nearer); the hills and the blocks hide the rest. A howitzer needs someone to
            see its target. Credits, as Armata&apos;s skirmishes have them: 1,000 to start, 200 a minute (less as the army grows, more
            when behind), a quarter of its price for each kill; blue&apos;s commander buys reinforcements, red buys answers to what it
            has seen, 30 units a side at most. Without one map, a new map per pair of battles, judged on maps 101–103.
          </p>
        </div>
      </CardContent>
    </Card>
  );
}
