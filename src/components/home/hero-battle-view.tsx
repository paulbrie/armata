"use client";

import { useEffect, useRef, useState } from "react";
import { useDeepSubject } from "subjecto/react";
import { paramCount } from "@/lib/lite/brain";
import { COMMANDER_NET } from "@/lib/lite/commander";
import { FIELD, HEIGHT_POINTS } from "@/lib/lite/map";
import { DT, type Shot, type World } from "@/lib/lite/sim";
import { ARMY_NAME, type Side, type UnitKind } from "@/lib/lite/units";
import {
  createHeroBattle,
  easeCamera,
  heroNetworksOf,
  HERO_END_HOLD_S,
  HERO_SPEEDS,
  HERO_STILL_AT_S,
  heroFrame,
  heroTally,
  heroWinner,
  nextHeroSeed,
  type HeroActivity,
  type HeroBattle,
  type HeroCamera,
  type HeroCommander,
  type HeroLogLine,
  type HeroNetworks,
  type HeroTally,
} from "@/components/home/hero-battle";
import { HeroNetwork } from "@/components/home/hero-network";
import { $home } from "@/store/subjects";
import { loadHomeNetworks, nextHomeMatch, setHomePick, setHomeSpeed, type HomePlayer } from "@/store/actions/home";

/**
 * The home page's hero picture (#584): a battle playing live, from above, in the page's look (cyan for West, red for
 * East, the navy ground). The lite simulator plays it in the browser (`hero-battle.ts`), one map after another. It
 * stops while the picture is off screen; with reduced motion it's a still of one battle, once the sides have met.
 * Decorative: the label says what it is, the numbers over it aren't read out.
 * #667: with Armata's credits; West's commander's decisions over the battle in green, a terminal's log; and when an
 * admin shows a save on the home page, West plays its networks and its commander's network is drawn under the battle.
 * #669: two saves fight each other (two different of those shown, at random, or as the visitor picks them), named over
 * the battle; the visitor chooses the speed; each commander's decisions (and network) under the battle, apart.
 */

const COLOR: Record<Side, string> = { blue: "#73dbff", red: "#ff6152" };
const GROUND = "#050f17";
const NEUTRAL = "#a9b0bb";
/** the commander's log: a terminal's green */
const LOG = "#5cf08a";
/** log lines shown per side */
const LOG_SHOWN = 8;
/** Seconds of battle a shot stays drawn */
const SHOT_S = 1.5;

interface Drawn {
  shot: Shot;
  at: number;
}

interface HudSide {
  networks: HeroNetworks | null;
  log: HeroLogLine[];
  commander: HeroCommander | null;
  activity: HeroActivity | null;
}

interface Hud {
  seed: number;
  time: number;
  tally: HeroTally;
  winner: Side | null | undefined;
  sides: Record<Side, HudSide>;
}

const SIDES = ["blue", "red"] as const;

/** The ground's relief, once per map: a small picture of its heights, lighter the higher (the canvas stretches it). */
function relief(world: World): HTMLCanvasElement | null {
  const { heights } = world.map;
  if (heights.length !== HEIGHT_POINTS * HEIGHT_POINTS) return null;
  let low = Infinity;
  let high = -Infinity;
  for (const h of heights) {
    low = Math.min(low, h);
    high = Math.max(high, h);
  }
  if (!(high > low)) return null;
  const canvas = document.createElement("canvas");
  canvas.width = HEIGHT_POINTS;
  canvas.height = HEIGHT_POINTS;
  const context = canvas.getContext("2d");
  if (!context) return null;
  const image = context.createImageData(HEIGHT_POINTS, HEIGHT_POINTS);
  for (let j = 0; j < HEIGHT_POINTS; j += 1) {
    for (let i = 0; i < HEIGHT_POINTS; i += 1) {
      const t = (heights[j * HEIGHT_POINTS + i]! - low) / (high - low);
      // north (high z) at the top
      const k = ((HEIGHT_POINTS - 1 - j) * HEIGHT_POINTS + i) * 4;
      image.data[k] = 115;
      image.data[k + 1] = 219;
      image.data[k + 2] = 255;
      image.data[k + 3] = Math.round(t * 34);
    }
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

/** A unit's mark, pointing up (the caller turns it to its heading). */
function mark(context: CanvasRenderingContext2D, kind: UnitKind, size: number) {
  context.beginPath();
  switch (kind) {
    case "infantry":
      context.arc(0, 0, size * 0.45, 0, Math.PI * 2);
      break;
    case "tank":
      context.rect(-size * 0.7, -size * 0.85, size * 1.4, size * 1.7);
      break;
    case "transport":
      context.roundRect(-size * 0.6, -size * 0.8, size * 1.2, size * 1.6, size * 0.4);
      break;
    case "artillery":
      context.moveTo(0, -size);
      context.lineTo(size * 0.8, size * 0.7);
      context.lineTo(-size * 0.8, size * 0.7);
      context.closePath();
      break;
    case "helicopter":
      context.moveTo(0, -size);
      context.lineTo(size * 0.75, 0);
      context.lineTo(0, size);
      context.lineTo(-size * 0.75, 0);
      context.closePath();
      break;
  }
}

function draw(
  context: CanvasRenderingContext2D,
  pixels: number,
  camera: HeroCamera,
  world: World,
  ground: HTMLCanvasElement | null,
  shots: Drawn[],
  blend: number,
) {
  const scale = pixels / camera.span;
  const left = camera.x - camera.span / 2;
  const top = camera.z + camera.span / 2;
  const px = (x: number) => (x - left) * scale;
  const pz = (z: number) => (top - z) * scale;

  context.fillStyle = GROUND;
  context.fillRect(0, 0, pixels, pixels);
  if (ground) {
    // the relief's picture covers the whole field: the part in the frame
    const cell = ground.width / FIELD;
    context.imageSmoothingEnabled = true;
    context.drawImage(ground, left * cell, (FIELD - top) * cell, camera.span * cell, camera.span * cell, 0, 0, pixels, pixels);
  }
  // the grid: 200 m squares
  context.strokeStyle = "rgba(115,219,255,0.06)";
  context.lineWidth = 1;
  context.beginPath();
  for (let m = 200; m < FIELD; m += 200) {
    context.moveTo(px(m), 0);
    context.lineTo(px(m), pixels);
    context.moveTo(0, pz(m));
    context.lineTo(pixels, pz(m));
  }
  context.stroke();
  // the field's edge, when the frame reaches it
  context.strokeStyle = "rgba(115,219,255,0.2)";
  context.strokeRect(px(0), pz(FIELD), FIELD * scale, FIELD * scale);

  // buildings
  context.fillStyle = "#0e2433";
  context.strokeStyle = "rgba(115,219,255,0.28)";
  for (const building of world.map.buildings) {
    const x = px(Math.min(building.x0, building.x1));
    const y = pz(Math.max(building.z0, building.z1));
    const w = Math.abs(building.x1 - building.x0) * scale;
    const h = Math.abs(building.z1 - building.z0) * scale;
    context.fillRect(x, y, w, h);
    context.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
  }

  // zones: their holder's colour; the arc, how far they've turned
  world.zones.forEach((zone, index) => {
    const color = zone.owner ? COLOR[zone.owner] : NEUTRAL;
    const r = zone.r * scale;
    context.save();
    context.globalAlpha = zone.owner ? 0.16 : 0.06;
    context.fillStyle = color;
    context.beginPath();
    context.arc(px(zone.x), pz(zone.z), r, 0, Math.PI * 2);
    context.fill();
    context.restore();
    context.setLineDash([4, 4]);
    context.strokeStyle = color;
    context.lineWidth = 1;
    context.beginPath();
    context.arc(px(zone.x), pz(zone.z), r, 0, Math.PI * 2);
    context.stroke();
    context.setLineDash([]);
    if (zone.progress !== 0) {
      context.strokeStyle = zone.progress > 0 ? COLOR.blue : COLOR.red;
      context.lineWidth = 2.5;
      context.beginPath();
      context.arc(px(zone.x), pz(zone.z), r + 3, -Math.PI / 2, -Math.PI / 2 + Math.abs(zone.progress) * Math.PI * 2);
      context.stroke();
    }
    context.fillStyle = color;
    context.font = `600 ${Math.max(10, Math.round(pixels / 36))}px var(--font-display), sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(String.fromCharCode(65 + index), px(zone.x), pz(zone.z));
  });

  // shots: a line from the shooter to where it landed, fading; a ring where a shell burst
  for (const { shot, at } of shots) {
    const age = (world.time - at) / SHOT_S;
    if (age >= 1) continue;
    context.save();
    context.globalAlpha = 0.75 * (1 - age);
    context.strokeStyle = COLOR[shot.side];
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(px(shot.fromX), pz(shot.fromZ));
    context.lineTo(px(shot.toX), pz(shot.toZ));
    context.stroke();
    const burst = shot.splash > 0 ? shot.splash * scale * (0.6 + age) : shot.hit ? 3 + age * 4 : 0;
    if (burst > 0) {
      context.strokeStyle = "#ffcc66";
      context.beginPath();
      context.arc(px(shot.toX), pz(shot.toZ), burst, 0, Math.PI * 2);
      context.stroke();
    }
    context.restore();
  }

  // missiles and shells in the air
  context.fillStyle = "#ffcc66";
  for (const flight of world.flights) {
    const t = Math.min(1, Math.max(0, (world.time - DT * (1 - blend) - flight.launched) / Math.max(1e-6, flight.arrives - flight.launched)));
    const target = flight.target >= 0 ? world.units[flight.target] : null;
    const tx = target ? target.x : flight.x;
    const tz = target ? target.z : flight.z;
    context.beginPath();
    context.arc(px(flight.fromX + (tx - flight.fromX) * t), pz(flight.fromZ + (tz - flight.fromZ) * t), 1.6, 0, Math.PI * 2);
    context.fill();
  }

  // units: wrecks first, then the ground, then the air
  const size = Math.max(4, pixels / 75);
  for (const unit of world.units) {
    if (unit.alive || unit.reserve) continue;
    const x = px(unit.x);
    const y = pz(unit.z);
    context.strokeStyle = "rgba(169,176,187,0.45)";
    context.lineWidth = 1.5;
    context.beginPath();
    context.moveTo(x - size * 0.6, y - size * 0.6);
    context.lineTo(x + size * 0.6, y + size * 0.6);
    context.moveTo(x + size * 0.6, y - size * 0.6);
    context.lineTo(x - size * 0.6, y + size * 0.6);
    context.stroke();
  }
  for (const air of [false, true]) {
    for (const unit of world.units) {
      if (!unit.alive || unit.reserve || unit.aboard >= 0 || unit.stats.air !== air) continue;
      const x = px(unit.px + (unit.x - unit.px) * blend);
      const y = pz(unit.pz + (unit.z - unit.pz) * blend);
      context.save();
      if (air) {
        // its shadow on the ground, below and to the side
        context.save();
        context.translate(x + size * 0.8, y + size * 1.2);
        context.rotate(unit.heading);
        mark(context, unit.kind, size);
        context.fillStyle = "rgba(0,0,0,0.45)";
        context.fill();
        context.restore();
      }
      context.translate(x, y);
      context.rotate(unit.heading);
      mark(context, unit.kind, size);
      context.globalAlpha = 0.35 + 0.65 * Math.max(0, Math.min(1, unit.hp / unit.stats.hp));
      context.fillStyle = COLOR[unit.side];
      context.fill();
      context.globalAlpha = 1;
      context.strokeStyle = GROUND;
      context.lineWidth = 1.2;
      context.stroke();
      context.restore();
    }
  }
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

const credits = (value: number) => value.toLocaleString("en-US");

const networksOf = (player: HomePlayer): HeroNetworks | null => (player ? heroNetworksOf(player.name, player.save) : null);

/** What plays a side, in a word: its save's name, or the rules */
const playerName = (side: HudSide | undefined) => side?.networks?.name ?? "Plain rules";

const CONTROL = "border border-[#73dbff]/30 bg-[#050f17] font-mono text-[0.65rem] tracking-[0.06em] focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-[#73dbff]";

/** #669: who plays a side: a save shown on the home page picked at random, one of them, or the plain rules */
function SidePicker({ side, playing }: { side: Side; playing: string | null }) {
  const [networks] = useDeepSubject($home, "networks");
  const [pick] = useDeepSubject($home, "pick");
  const other = pick[side === "blue" ? "red" : "blue"];
  return (
    <label className="flex min-w-0 items-center gap-1.5">
      <span className="text-[0.6rem] tracking-[0.16em] uppercase" style={{ color: COLOR[side] }}>
        {ARMY_NAME[side]}
      </span>
      <select
        value={pick[side]}
        onChange={(event) => setHomePick(side, event.target.value)}
        className={`${CONTROL} min-w-0 max-w-[11rem] truncate px-1.5 py-1`}
        style={{ color: COLOR[side] }}
      >
        <option value="random">{networks.length ? `Random${pick[side] === "random" && playing ? `: ${playing}` : ""}` : "Random"}</option>
        {networks.map((network) => (
          <option key={network.id} value={network.id} disabled={network.id === other}>
            {network.name} · gen {network.generation}
            {network.wins !== null && network.maps !== null ? ` · won ${network.wins}/${network.maps}` : ""}
          </option>
        ))}
        <option value="rules">Plain rules</option>
      </select>
    </label>
  );
}

/** #669: the simulation's speed: seconds of battle per second on screen */
function SpeedPicker() {
  const [speed] = useDeepSubject($home, "speed");
  return (
    <div role="group" aria-label="Simulation speed" className="flex">
      {HERO_SPEEDS.map((each) => (
        <button
          key={each}
          type="button"
          aria-pressed={speed === each}
          onClick={() => setHomeSpeed(each)}
          className={`${CONTROL} -ml-px px-2 py-1 tabular-nums first:ml-0 ${speed === each ? "bg-[#73dbff]/15 text-[#e6f5ff]" : "text-[#a9b0bb] hover:text-[#e6f5ff]"}`}
        >
          {each}×
        </button>
      ))}
    </div>
  );
}

/** #669: a side's commander's decisions (and its network when it has one), apart from the battle */
function Decisions({ side, hud }: { side: Side; hud: HudSide | undefined }) {
  const networks = hud?.networks ?? null;
  const commander = hud?.commander ?? null;
  const log = hud?.log ?? [];
  return (
    <section aria-label={`${ARMY_NAME[side]}'s commander's decisions`} className="flex min-w-0 flex-col gap-1.5 border border-[#73dbff]/20 bg-[#050f17] p-2">
      <h3 className="truncate font-mono text-[0.6rem] tracking-[0.08em] uppercase" style={{ color: COLOR[side] }}>
        {ARMY_NAME[side]}&apos;s commander · {playerName(hud)}
        {networks ? ` · gen ${networks.generation}` : ""}
      </h3>
      {commander && (
        <div className="flex flex-col gap-0.5">
          <span className="font-mono text-[0.55rem] tracking-[0.08em] text-[#a9b0bb] uppercase">
            {commander.features.length} → {commander.hidden} → {commander.outputs.length} · {credits(paramCount(commander.hidden, COMMANDER_NET))} weights
          </span>
          <HeroNetwork commander={commander} activity={hud?.activity ?? null} />
        </div>
      )}
      <ol className="flex h-[9.5rem] flex-col justify-end gap-0.5 overflow-hidden font-mono text-[0.6rem] leading-snug sm:text-[0.65rem]" style={{ color: LOG }}>
        {log.map((line, index) => (
          <li key={`${line.time}-${index}-${line.text}`} className="truncate" style={{ opacity: 0.4 + (0.6 * (index + 1)) / log.length }}>
            {`${clock(line.time)}  ${line.text}`}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function HeroBattleView({ className = "" }: { className?: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hud, setHud] = useState<Hud | null>(null);
  const [status] = useDeepSubject($home, "status");
  const [pick] = useDeepSubject($home, "pick");
  const [speed] = useDeepSubject($home, "speed");
  const pace = useRef(speed);

  useEffect(() => {
    void loadHomeNetworks();
  }, []);

  // the speed changes the battle's pace, not the battle
  useEffect(() => {
    pace.current = speed;
  }, [speed]);

  // a new battle once the saves shown are listed, and whenever the visitor picks who plays
  useEffect(() => {
    const box = frame.current;
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!box || !element || !context || (status !== "ready" && status !== "failed")) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let cancelled = false;
    let seed: number | undefined;
    let battle: HeroBattle | null = null;
    let starting = false;
    let ground: HTMLCanvasElement | null = null;
    let camera: HeroCamera = { x: FIELD / 2, z: FIELD / 2, span: FIELD };
    let shots: Drawn[] = [];
    /** seconds of battle owed to the simulator, and how long the end has been on screen */
    let owed = 0;
    let ended = 0;
    let pixels = 0;
    let visible = true;
    let raf = 0;
    let last = 0;
    let hudAt = -Infinity;

    const report = () => {
      if (!battle) return;
      const { world, sides } = battle;
      const side = (each: Side): HudSide => ({
        networks: sides[each].networks,
        log: sides[each].log.slice(-LOG_SHOWN),
        commander: sides[each].commander,
        activity: sides[each].commander?.activity ?? null,
      });
      setHud({
        seed: seed!,
        time: world.time,
        tally: heroTally(world),
        winner: world.over ? heroWinner(world) : undefined,
        sides: { blue: side("blue"), red: side("red") },
      });
    };

    /** the next battle: who plays it (read when first played), on a new map */
    const begin = async () => {
      starting = true;
      const match = await nextHomeMatch();
      starting = false;
      if (cancelled) return;
      seed = nextHeroSeed(Math.random, seed);
      battle = createHeroBattle(seed, networksOf(match.blue), networksOf(match.red));
      ground = relief(battle.world);
      camera = heroFrame(battle.world);
      shots = [];
      owed = 0;
      ended = 0;
      hudAt = -Infinity;
    };

    const advance = (playing: HeroBattle) => {
      playing.advance();
      const { world } = playing;
      for (const shot of world.shots) shots.push({ shot, at: world.time });
      if (shots.length > 200 || (shots[0] && world.time - shots[0].at > SHOT_S)) shots = shots.filter((each) => world.time - each.at < SHOT_S);
    };

    const paint = (blend: number) => {
      if (battle) draw(context, pixels, camera, battle.world, ground, shots, blend);
      else {
        context.fillStyle = GROUND;
        context.fillRect(0, 0, pixels, pixels);
      }
    };

    const resize = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      pixels = Math.round(box.clientWidth * ratio);
      element.width = pixels;
      element.height = pixels;
      if (still || !raf) paint(1);
    };

    const tick = (now: number) => {
      raf = 0;
      if (!visible || cancelled) return;
      const seconds = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      const playing = battle;
      if (playing) {
        if (playing.world.over) {
          ended += seconds;
          if (ended >= HERO_END_HOLD_S && !starting) void begin();
        } else {
          owed += seconds * pace.current;
          while (owed >= DT && !playing.world.over) {
            advance(playing);
            owed -= DT;
          }
        }
        // the camera glides to hold everyone standing (about a second to get most of the way)
        camera = easeCamera(camera, heroFrame(playing.world), 1 - Math.exp(-seconds * 2));
      }
      paint(!playing || playing.world.over ? 1 : Math.min(1, owed / DT));
      if (playing && (now - hudAt > 250 || playing.world.over)) {
        hudAt = now;
        report();
      }
      raf = requestAnimationFrame(tick);
    };

    const observer = new ResizeObserver(resize);
    observer.observe(box);
    resize();

    if (still) {
      void begin().then(() => {
        const playing = battle;
        if (cancelled || !playing) return;
        while (playing.world.time < HERO_STILL_AT_S && !playing.world.over) advance(playing);
        camera = heroFrame(playing.world);
        paint(1);
        report();
      });
      return () => {
        cancelled = true;
        observer.disconnect();
      };
    }

    void begin();
    // off screen (or a hidden tab): no frames, no battle
    const seen = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      if (visible && !raf) {
        last = 0;
        raf = requestAnimationFrame(tick);
      }
    });
    seen.observe(box);
    raf = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      seen.disconnect();
      observer.disconnect();
    };
  }, [status, pick.blue, pick.red]);

  const west = hud?.sides.blue;
  const east = hud?.sides.red;
  const trained = Boolean(west?.networks || east?.networks);

  return (
    <figure className={`relative flex flex-col gap-2 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
          <SidePicker side="blue" playing={west?.networks?.name ?? null} />
          <span className="text-[0.6rem] tracking-[0.16em] text-[#a9b0bb] uppercase">vs</span>
          <SidePicker side="red" playing={east?.networks?.name ?? null} />
        </div>
        <SpeedPicker />
      </div>
      <div
        ref={frame}
        role="img"
        aria-label={`A battle playing live in this page: West in cyan (${playerName(west)}) against East in red (${playerName(east)}), buying reinforcements and fighting over three zones among the buildings; each commander's decisions are listed under it.`}
        className="relative aspect-square w-full overflow-hidden border border-[#73dbff]/30 bg-[#050f17]"
      >
        <canvas ref={canvas} className="absolute inset-0 size-full" />
        <span aria-hidden className="absolute -top-px -left-px size-3 border-t-2 border-l-2 border-[#73dbff]" />
        <span aria-hidden className="absolute -right-px -bottom-px size-3 border-r-2 border-b-2 border-[#73dbff]" />
        {hud && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-2 p-2 text-[0.6rem] tracking-[0.06em] whitespace-nowrap uppercase sm:p-3 sm:text-[0.65rem] sm:tracking-[0.16em]"
          >
            <span className="flex min-w-0 flex-col gap-1 bg-[#050f17]/75 px-2 py-1">
              {SIDES.map((side) => (
                <span key={side} className="flex min-w-0 gap-[0.5em] tabular-nums" style={{ color: COLOR[side] }}>
                  <span className="max-w-[7em] shrink-0 truncate normal-case">{playerName(hud.sides[side])}</span>
                  <span>
                    {hud.tally.left[side]}/{hud.tally.start[side]} · zones {hud.tally.zones[side]} · {credits(hud.tally.credits[side])} cr
                  </span>
                </span>
              ))}
            </span>
            <span className="bg-[#050f17]/75 px-2 py-1 text-right text-[#e6f5ff] tabular-nums">
              Map {hud.seed} · {clock(hud.time)}
            </span>
          </div>
        )}
        {hud?.winner !== undefined && (
          <p
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-1/2 mx-auto w-fit max-w-[90%] -translate-y-1/2 truncate bg-[#050f17]/85 px-4 py-1.5 font-[family-name:var(--font-display)] text-xl tracking-[0.22em] uppercase"
            style={{ color: hud.winner ? COLOR[hud.winner] : NEUTRAL }}
          >
            {hud.winner ? `${ARMY_NAME[hud.winner]} wins` : "A draw"}
          </p>
        )}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <Decisions side="blue" hud={west} />
        <Decisions side="red" hud={east} />
      </div>
      <figcaption className="text-[0.7rem] leading-relaxed tracking-[0.06em] text-[#a9b0bb]">
        {trained ? (
          <>
            Live, in your browser: the arena&apos;s lite simulator. Trained networks play (one per unit, and a commander that
            sends each kind to a zone and buys reinforcements), against each other or against simple rules. Armata&apos;s
            credits on both sides, a new map every battle.
          </>
        ) : (
          <>Live, in your browser: the arena&apos;s lite simulator, both sides on simple rules, with Armata&apos;s credits. A new map every battle.</>
        )}
      </figcaption>
    </figure>
  );
}
