"use client";

import { useEffect, useMemo, useRef, useState } from "react";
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
  HERO_SPEED,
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
import { homeSave, loadHomeNetworks } from "@/store/actions/home";

/**
 * The home page's hero picture (#584): a battle playing live, from above, in the page's look (cyan for West, red for
 * East, the navy ground). The lite simulator plays it in the browser (`hero-battle.ts`), one map after another. It
 * stops while the picture is off screen; with reduced motion it's a still of one battle, once the sides have met.
 * Decorative: the label says what it is, the numbers over it aren't read out.
 * #667: with Armata's credits; West's commander's decisions over the battle in green, a terminal's log; and when an
 * admin shows a save on the home page, West plays its networks and its commander's network is drawn under the battle.
 */

const COLOR: Record<Side, string> = { blue: "#73dbff", red: "#ff6152" };
const GROUND = "#050f17";
const NEUTRAL = "#a9b0bb";
/** the commander's log: a terminal's green */
const LOG = "#5cf08a";
/** log lines shown over the battle */
const LOG_SHOWN = 6;
/** Seconds of battle a shot stays drawn */
const SHOT_S = 1.5;

interface Drawn {
  shot: Shot;
  at: number;
}

interface Hud {
  seed: number;
  time: number;
  tally: HeroTally;
  winner: Side | null | undefined;
  log: HeroLogLine[];
  commander: HeroCommander | null;
  activity: HeroActivity | null;
}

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

export function HeroBattleView({ className = "" }: { className?: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [hud, setHud] = useState<Hud | null>(null);
  const [status] = useDeepSubject($home, "status");

  useEffect(() => {
    void loadHomeNetworks();
  }, []);

  // the save an admin shows here, once read (the battle starts on the rules meanwhile, then plays it from a new map)
  const networks = useMemo<HeroNetworks | null>(() => {
    const save = homeSave();
    const shown = $home.getValue().network;
    return status === "ready" && save && shown ? heroNetworksOf(shown.name, save) : null;
  }, [status]);

  useEffect(() => {
    const box = frame.current;
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!box || !element || !context) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    let seed = nextHeroSeed(Math.random);
    let battle: HeroBattle = createHeroBattle(seed, networks);
    let ground = relief(battle.world);
    let camera = heroFrame(battle.world);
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
      const { world } = battle;
      setHud({
        seed,
        time: world.time,
        tally: heroTally(world),
        winner: world.over ? heroWinner(world) : undefined,
        log: battle.log.slice(-LOG_SHOWN),
        commander: battle.commander,
        activity: battle.commander?.activity ?? null,
      });
    };

    const advance = () => {
      battle.advance();
      for (const shot of battle.world.shots) shots.push({ shot, at: battle.world.time });
      if (shots.length > 200 || (shots[0] && battle.world.time - shots[0].at > SHOT_S)) shots = shots.filter((each) => battle.world.time - each.at < SHOT_S);
    };

    const resize = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const width = box.clientWidth;
      pixels = Math.round(width * ratio);
      element.width = pixels;
      element.height = pixels;
      if (still || !raf) draw(context, pixels, camera, battle.world, ground, shots, 1);
    };

    const tick = (now: number) => {
      raf = 0;
      if (!visible) return;
      const seconds = last ? Math.min(0.1, (now - last) / 1000) : 0;
      last = now;
      if (battle.world.over) {
        ended += seconds;
        if (ended >= HERO_END_HOLD_S) {
          seed = nextHeroSeed(Math.random, seed);
          battle = createHeroBattle(seed, networks);
          ground = relief(battle.world);
          camera = heroFrame(battle.world);
          shots = [];
          owed = 0;
          ended = 0;
          hudAt = -Infinity;
        }
      } else {
        owed += seconds * HERO_SPEED;
        while (owed >= DT && !battle.world.over) {
          advance();
          owed -= DT;
        }
      }
      // the camera glides to hold everyone standing (about a second to get most of the way)
      camera = easeCamera(camera, heroFrame(battle.world), 1 - Math.exp(-seconds * 2));
      draw(context, pixels, camera, battle.world, ground, shots, battle.world.over ? 1 : Math.min(1, owed / DT));
      if (now - hudAt > 250 || battle.world.over) {
        hudAt = now;
        report();
      }
      raf = requestAnimationFrame(tick);
    };

    const observer = new ResizeObserver(resize);
    observer.observe(box);
    resize();

    if (still) {
      while (battle.world.time < HERO_STILL_AT_S && !battle.world.over) advance();
      camera = heroFrame(battle.world);
      draw(context, pixels, camera, battle.world, ground, shots, 1);
      report();
      return () => observer.disconnect();
    }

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
      cancelAnimationFrame(raf);
      seen.disconnect();
      observer.disconnect();
    };
  }, [networks]);

  const commander = hud?.commander ?? null;

  return (
    <figure className={`relative flex flex-col gap-2 ${className}`}>
      <div
        ref={frame}
        role="img"
        aria-label={
          networks
            ? `A battle playing live in this page: West in cyan, played by the trained networks ${networks.name}, against East in red on simple rules, buying reinforcements and fighting over three zones among the buildings; West's commander's orders are logged over it.`
            : "A battle playing live in this page: West in cyan against East in red, both on simple rules, buying reinforcements and fighting over three zones among the buildings."
        }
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
            <span className="flex flex-col gap-1 bg-[#050f17]/75 px-2 py-1">
              <span className="text-[#73dbff] tabular-nums">
                {ARMY_NAME.blue} {hud.tally.left.blue}/{hud.tally.start.blue} · zones {hud.tally.zones.blue} · {credits(hud.tally.credits.blue)} cr
              </span>
              <span className="text-[#ff6152] tabular-nums">
                {ARMY_NAME.red} {hud.tally.left.red}/{hud.tally.start.red} · zones {hud.tally.zones.red} · {credits(hud.tally.credits.red)} cr
              </span>
            </span>
            <span className="bg-[#050f17]/75 px-2 py-1 text-right text-[#e6f5ff] tabular-nums">
              Map {hud.seed} · {clock(hud.time)}
            </span>
          </div>
        )}
        {hud && hud.log.length > 0 && (
          <ol
            aria-hidden
            className="pointer-events-none absolute bottom-0 left-0 flex max-w-[85%] flex-col gap-0.5 p-3 font-mono text-[0.6rem] leading-snug sm:text-[0.65rem]"
            style={{ color: LOG }}
          >
            {hud.log.map((line, index) => (
              <li
                key={`${line.time}-${index}-${line.text}`}
                className="w-fit bg-[#050f17]/75 px-1.5 whitespace-pre"
                style={{ opacity: 0.35 + (0.65 * (index + 1)) / hud.log.length }}
              >
                {`${clock(line.time)}  ${line.text}`}
              </li>
            ))}
          </ol>
        )}
        {hud?.winner !== undefined && (
          <p
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-1/2 mx-auto w-fit -translate-y-1/2 bg-[#050f17]/85 px-4 py-1.5 font-[family-name:var(--font-display)] text-xl tracking-[0.22em] uppercase"
            style={{ color: hud.winner ? COLOR[hud.winner] : NEUTRAL }}
          >
            {hud.winner ? `${ARMY_NAME[hud.winner]} wins` : "A draw"}
          </p>
        )}
      </div>
      {commander && networks && (
        <div className="flex flex-col gap-1 border border-[#73dbff]/20 bg-[#050f17] p-2">
          <span className="font-mono text-[0.6rem] tracking-[0.08em] uppercase" style={{ color: LOG }}>
            West&apos;s commander · {networks.name} · generation {networks.generation} · {commander.features.length} → {commander.hidden} →{" "}
            {commander.outputs.length} · {credits(paramCount(commander.hidden, COMMANDER_NET))} weights
          </span>
          <HeroNetwork commander={commander} activity={hud?.activity ?? null} />
        </div>
      )}
      <figcaption className="text-[0.7rem] leading-relaxed tracking-[0.06em] text-[#a9b0bb]">
        {networks ? (
          <>
            Live, in your browser: the arena&apos;s lite simulator. West plays trained networks (one per unit, and a commander
            that sends each kind to a zone and buys reinforcements); East plays simple rules. Armata&apos;s credits on both sides,
            a new map every battle.
          </>
        ) : (
          <>Live, in your browser: the arena&apos;s lite simulator, both sides on simple rules, with Armata&apos;s credits. A new map every battle.</>
        )}
      </figcaption>
    </figure>
  );
}
