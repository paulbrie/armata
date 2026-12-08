"use client";

import { useEffect, useRef } from "react";
// three.js' WebGPU build (#470: the battle drawn with WebGPU; WebGL 2 where the browser has no WebGPU)
import * as THREE from "three/webgpu";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { $lite } from "@/store/subjects";
import { advanceLiteWatch, liteWatchAlpha, liteWatchShots, liteWatchWorld, selectLiteUnit } from "@/store/actions/lite";
import { buildModel, type Model } from "@/components/lite/models";
import { FIELD, heightAt, HEIGHT_POINTS, type LiteMap } from "@/lib/lite/map";
import { pathTo } from "@/lib/lite/nav";
import { altitude, DT, goalOf, onField, statsOf, type Flight, type Order, type Shot, type Unit, type World } from "@/lib/lite/sim";
import { ZONE_NAMES } from "@/lib/lite/commander";
import { createBattleSounds, type FireSound } from "@/components/lite/sounds";
import { VIEW_CELLS, viewshed } from "@/lib/lite/viewshed";
import { FLIGHT_HEIGHT, KINDS, type Side, type UnitKind, type Weapon } from "@/lib/lite/units";

/**
 * #470, the lite battle in 3D (three.js): the 2 km field's relief (shaded, greener low, sandier high), its village
 * blocks standing on the ground, the three zones as rings of light tinted by who holds them (and how far it has
 * turned), and every unit, its own army's model (`models.ts`) in its side's colour, drawn 4 times life size so it
 * reads from above. Shots are lines from the shooter to where they landed, missiles and shells too (when they land);
 * shells leave a ring their blast's size. Drag to turn round the field, scroll or pinch to zoom.
 * A double click on a unit glides the camera to it and follows it (a double click on the ground: the whole field).
 * The blue unit whose network is shown has an amber ring, and an amber line along its way to where its order sends it
 * (the simulator's way round the blocks and up the easy slopes); clicking a blue unit shows its network. Under fog of
 * war, "what blue sees" draws only the red units blue sees, and the shots of those. It also tints the ground blue's
 * units see from where they stand (`viewshed.ts`: the hills and the blocks hide what's behind them), amber for the
 * unit whose network is shown.
 * Over each unit, its kind's icon, its life bar (green to red) and, when it carries limited ammunition (missiles,
 * shells, a gun's rounds), its ammo bar; each hit it takes rises over it as a number ("−35", "destroyed"). Over a
 * blue unit's bars (and a red one's under self-play), its commander's order for its kind (#474: the zone and the
 * stance; "Orders over the units").
 * The battle is stepped here, each frame, by `advanceLiteWatch`.
 * Drawn with WebGPU (three.js' WebGPURenderer, #470), which falls back to WebGL 2 by itself where the browser has no
 * WebGPU; the corner says which.
 */

export const SIDE_COLOR: Record<Side, string> = { blue: "#3987e5", red: "#e66767" };
const NEUTRAL = new THREE.Color("#9a9890");
const WRECK = new THREE.Color("#3b3b38");
const LOW = new THREE.Color("#2f4a2c");
const HIGH = new THREE.Color("#b3a674");
const SKY = "#0d1418";

// the simulator's x, z (metres, blue in the south) → the scene's x, z, centred, the south nearer the camera; heights
// drawn RELIEF times taller (100 m of hills on 2 km read flat otherwise)
const RELIEF = 1.6;
const sx = (x: number) => x - FIELD / 2;
const sz = (z: number) => FIELD / 2 - z;
const sy = (height: number) => height * RELIEF;

/** what each kind's icon shows above it (the legend's shapes) */
const GLYPH: Record<UnitKind, string> = { infantry: "●", tank: "■", helicopter: "▲", transport: "▬", artillery: "⬢" };

/** An icon that keeps its size on screen, so a unit reads from afar: its kind's shape in its side's colour. */
function iconTexture(side: Side, kind: UnitKind): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext("2d");
  if (context) {
    context.font = "bold 48px system-ui, sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.lineWidth = 6;
    context.strokeStyle = "#0d1418";
    context.strokeText(GLYPH[kind], 32, 34);
    context.fillStyle = SIDE_COLOR[side];
    context.fillText(GLYPH[kind], 32, 34);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

interface UnitMark {
  unit: Unit;
  /** what it was drawn as (#470: a reinforcement bought becomes its kind, drawn again then) */
  kind: UnitKind;
  reserve: boolean;
  group: THREE.Group;
  model: Model;
  /** a helicopter's shadow on the ground */
  shadow: THREE.Mesh | null;
  icon: THREE.Sprite;
  /** its life bar (fill over background) and, when it carries limited ammunition, its ammo bar */
  life: Bar;
  ammo: Bar | null;
  /** its hit points when last drawn: less now, a hit to show */
  hp: number;
  /** a blue unit's order from its commander, over its bars (the text drawn, redrawn only when it changes) */
  order: OrderLabel | null;
}

/** A blue unit's order over it: the zone its commander sends its kind to, and the stance (#474). */
interface OrderLabel {
  sprite: THREE.Sprite;
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
  text: string;
}

const ORDER_W = 0.15;
const ORDER_H = 0.025;
const ORDER_PX = { w: 300, h: 50 };

/** "east · attack 0.6", its colour by the stance: attack red, survival green, balanced grey */
function orderText(order: Order): { text: string; colour: string } {
  const zone = ZONE_NAMES[order.zone] ?? String(order.zone);
  const value = Math.abs(order.stance).toFixed(1);
  if (order.stance > 0.2) return { text: `${zone} · attack ${value}`, colour: "#ff8a7a" };
  if (order.stance < -0.2) return { text: `${zone} · survival ${value}`, colour: "#7ee0a0" };
  return { text: `${zone} · balanced`, colour: "#d6dde2" };
}

function drawOrder(label: OrderLabel, order: Order) {
  const { text, colour } = orderText(order);
  if (text === label.text) return;
  label.text = text;
  const context = label.canvas.getContext("2d");
  if (!context) return;
  context.clearRect(0, 0, ORDER_PX.w, ORDER_PX.h);
  context.font = "600 26px system-ui, sans-serif";
  const width = Math.min(ORDER_PX.w - 4, context.measureText(text).width + 20);
  context.fillStyle = "rgba(13, 20, 24, 0.78)";
  context.beginPath();
  context.roundRect((ORDER_PX.w - width) / 2, 6, width, ORDER_PX.h - 12, 8);
  context.fill();
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = colour;
  context.fillText(text, ORDER_PX.w / 2, ORDER_PX.h / 2 + 1);
  label.texture.needsUpdate = true;
}

/** A bar over a unit's icon: a fill over a dark background, a fixed size on screen. */
interface Bar {
  back: THREE.Sprite;
  fill: THREE.Sprite;
  /** its bottom's height over the icon's middle, in the icon's screen units */
  lift: number;
}

/** a bar's size on screen (sizeAttenuation off: a share of the view's height), and the icon's */
const BAR_W = 0.028;
const BAR_H = 0.0034;
const ICON = 0.022;
/** a damage number's life on screen (ms) and rise (m) */
const POP_MS = 1600;
const POP_RISE = 60;

/** What a weapon sounds like when it fires. */
function fireSoundOf(weapon: Weapon): FireSound {
  if (weapon.indirect) return "howitzer";
  if (weapon.guidance !== "none") return "missile";
  if (weapon.class === "bullet") return "machinegun";
  return weapon.damage >= 100 || weapon.splash >= 10 ? "cannon" : "autocannon";
}

/** How big an explosion a landing makes: 0 none (a bullet), up to 1 (a heavy shell, a unit destroyed). */
function blastSizeOf(weapon: Weapon, hit: boolean): number {
  if (weapon.splash >= 20) return Math.min(1, weapon.splash / 40);
  if (!hit || weapon.class === "bullet") return 0;
  return weapon.damage >= 100 ? 0.5 : weapon.splash > 0 ? 0.3 : 0.15;
}

/** A soft round glow (projectiles, flashes). */
function glowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext("2d");
  if (context) {
    const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, "rgba(255,255,240,1)");
    gradient.addColorStop(0.35, "rgba(255,210,120,0.9)");
    gradient.addColorStop(1, "rgba(255,140,40,0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 64, 64);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const MAX_PROJECTILES = 96;
const MAX_TRACERS = 96;
const MAX_BURSTS = 96;
/** a gun round's tracer streaks from the gun to where it lands in this long (ms) */
const TRACER_MS = 220;

/** Shows a bar's share (0…1): the fill keeps its left edge on the background's. */
function setBar(bar: Bar, share: number) {
  const f = Math.max(0.001, Math.min(1, share));
  bar.fill.scale.set(BAR_W * f, BAR_H, 1);
  // a sprite's centre is where it's pinned: this keeps the fill's left edge at the bar's
  bar.fill.center.set(1 / (2 * f), -bar.lift / BAR_H);
}

/** The share of its limited ammunition (missiles, shells, a gun's rounds) a unit has left, or null when all is unlimited. */
function ammoShare(unit: Unit): number | null {
  let left = 0;
  let carried = 0;
  statsOf(unit).weapons.forEach((weapon, w) => {
    if (!Number.isFinite(weapon.ammo)) return;
    left += unit.ammo[w] ?? 0;
    carried += weapon.ammo;
  });
  return carried > 0 ? left / carried : null;
}

/** drawn this many times life size (a 7 m tank on a 2 km field is a speck; its icon says what it is from afar) */
const UNIT_SCALE = 5;
const MAX_SHOTS = 600;
const MAX_BLASTS = 48;
const ZONE_WALL = 14;

function disposeTree(object: THREE.Object3D) {
  object.traverse((child) => {
    const mesh = child as THREE.Mesh;
    mesh.geometry?.dispose();
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(material)) material.forEach((each) => each.dispose());
    else {
      // a sprite's own canvas (an icon, an order label)
      (material as THREE.SpriteMaterial | undefined)?.map?.dispose();
      material?.dispose();
    }
  });
}

/** The ground: a grid of the height map's points, coloured by height. */
function terrain(map: LiteMap): THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> {
  const segments = HEIGHT_POINTS - 1;
  const geometry = new THREE.PlaneGeometry(FIELD, FIELD, segments, segments).rotateX(-Math.PI / 2);
  const position = geometry.attributes.position!;
  const colors = new Float32Array(position.count * 3);
  let top = 1;
  for (const h of map.heights) top = Math.max(top, h);
  const color = new THREE.Color();
  for (let i = 0; i < position.count; i += 1) {
    // the plane's (x, z) are the scene's: back to the simulator's
    const h = heightAt(map, position.getX(i) + FIELD / 2, FIELD / 2 - position.getZ(i));
    position.setY(i, sy(h));
    color.copy(LOW).lerp(HIGH, h / top);
    colors.set([color.r, color.g, color.b], i * 3);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
}

export function Battlefield({ label }: { label: string }) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const box = holder.current;
    const surface = canvas.current;
    if (!box || !surface) return;
    let renderer: THREE.WebGPURenderer;
    try {
      renderer = new THREE.WebGPURenderer({ canvas: surface, antialias: true });
    } catch {
      box.dataset.failed = "true";
      return;
    }
    let disposed = false;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(SKY);
    scene.fog = new THREE.Fog(SKY, 3000, 6500);
    const camera = new THREE.PerspectiveCamera(45, 16 / 10, 5, 12_000);
    camera.position.set(0, 1600, 1900);
    const controls = new OrbitControls(camera, surface);
    controls.target.set(0, 0, 0);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI / 2 - 0.05;
    controls.minDistance = 120;
    controls.maxDistance = 5000;

    scene.add(new THREE.HemisphereLight("#cfe3ff", "#28301f", 1.1));
    // a low sun from the west: the slopes show
    const sun = new THREE.DirectionalLight("#fff4e0", 2.6);
    sun.position.set(-1800, 900, 400);
    scene.add(sun);

    // what changes with the map / the battle
    const mapGroup = new THREE.Group();
    const unitGroup = new THREE.Group();
    scene.add(mapGroup, unitGroup);
    let ground: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | null = null;
    // what blue's units see (#470): a grid of the field's squares, drawn as a tint laid on the ground
    const sightGrid = new Uint8Array(VIEW_CELLS * VIEW_CELLS);
    const sightPixels = new Uint8Array(VIEW_CELLS * VIEW_CELLS * 4);
    const sightTexture = new THREE.DataTexture(sightPixels, VIEW_CELLS, VIEW_CELLS, THREE.RGBAFormat);
    sightTexture.magFilter = THREE.LinearFilter;
    sightTexture.minFilter = THREE.LinearFilter;
    sightTexture.colorSpace = THREE.SRGBColorSpace;
    let sightLayer: THREE.Mesh | null = null;
    let sightAt = -Infinity;
    let zoneWalls: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>[] = [];
    let marks: UnitMark[] = [];
    let shownWorld: World | null = null;
    let shownMap: LiteMap | null = null;

    // shots: one set of line segments, coloured by side and faded by age (towards the sky)
    const shotPositions = new Float32Array(MAX_SHOTS * 6);
    const shotColors = new Float32Array(MAX_SHOTS * 6);
    const shotGeometry = new THREE.BufferGeometry();
    shotGeometry.setAttribute("position", new THREE.BufferAttribute(shotPositions, 3));
    shotGeometry.setAttribute("color", new THREE.BufferAttribute(shotColors, 3));
    const shotLines = new THREE.LineSegments(shotGeometry, new THREE.LineBasicMaterial({ vertexColors: true }));
    shotLines.frustumCulled = false;
    scene.add(shotLines);
    const blasts = Array.from({ length: MAX_BLASTS }, () => {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.85, 1, 32).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: "#ffb347", transparent: true, side: THREE.DoubleSide, depthWrite: false }),
      );
      ring.visible = false;
      scene.add(ring);
      return ring;
    });
    // the unit whose network is shown
    const marker = new THREE.Mesh(
      new THREE.RingGeometry(26, 32, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: "#f5c542", side: THREE.DoubleSide, depthWrite: false, transparent: true, opacity: 0.9 }),
    );
    marker.visible = false;
    scene.add(marker);
    // its way to where its order sends it, as the simulator finds it
    const PATH_POINTS = 256;
    const pathPositions = new Float32Array(PATH_POINTS * 3);
    const pathGeometry = new THREE.BufferGeometry();
    pathGeometry.setAttribute("position", new THREE.BufferAttribute(pathPositions, 3));
    const pathLine = new THREE.Line(pathGeometry, new THREE.LineBasicMaterial({ color: "#f5c542", transparent: true, opacity: 0.85 }));
    pathLine.frustumCulled = false;
    pathLine.visible = false;
    scene.add(pathLine);
    const sideColors: Record<Side, THREE.Color> = { blue: new THREE.Color(SIDE_COLOR.blue), red: new THREE.Color(SIDE_COLOR.red) };
    const sky = new THREE.Color(SKY);
    const white = new THREE.Color("#ffffff");

    // the bars' dark background, shared
    const barBack = new THREE.SpriteMaterial({ color: "#0d1418", transparent: true, opacity: 0.75, depthTest: false, sizeAttenuation: false });
    const lifeColor = new THREE.Color();
    const healthy = new THREE.Color("#5fd16a");
    const dying = new THREE.Color("#e34948");
    // damage numbers: rising from a unit hit, fading (a few reused, each with its own small canvas)
    const pops: { sprite: THREE.Sprite; canvas: HTMLCanvasElement; texture: THREE.CanvasTexture; born: number; y: number }[] = [];
    function pop(text: string, colour: string, x: number, y: number, z: number) {
      let entry = pops.find((each) => performance.now() - each.born > POP_MS);
      if (!entry) {
        if (pops.length >= 64) return;
        const canvas = document.createElement("canvas");
        canvas.width = 288;
        canvas.height = 48;
        const texture = new THREE.CanvasTexture(canvas);
        texture.colorSpace = THREE.SRGBColorSpace;
        const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, sizeAttenuation: false }));
        sprite.scale.set(0.09, 0.015, 1);
        sprite.renderOrder = 5;
        scene.add(sprite);
        entry = { sprite, canvas, texture, born: 0, y: 0 };
        pops.push(entry);
      }
      const context = entry.canvas.getContext("2d");
      if (context) {
        context.clearRect(0, 0, 288, 48);
        context.font = "bold 32px system-ui, sans-serif";
        context.textAlign = "center";
        context.textBaseline = "middle";
        context.lineWidth = 6;
        context.strokeStyle = "#0d1418";
        context.strokeText(text, 144, 26);
        context.fillStyle = colour;
        context.fillText(text, 144, 26);
      }
      entry.texture.needsUpdate = true;
      entry.born = performance.now();
      entry.y = y;
      entry.sprite.position.set(x, y, z);
      entry.sprite.visible = true;
    }

    // —— #470: what flies, fires and blows up, and its sounds ——
    const sounds = createBattleSounds();
    const seenFlights = new WeakSet<Flight>();
    const seenShots = new WeakSet<Shot>();
    const glow = glowTexture();
    // missiles and shells in the air: a glow each, and a short trail behind
    const projectiles = Array.from({ length: MAX_PROJECTILES }, () => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, transparent: true, depthWrite: false, sizeAttenuation: false, blending: THREE.AdditiveBlending }));
      sprite.scale.setScalar(0.009);
      sprite.renderOrder = 6;
      sprite.visible = false;
      scene.add(sprite);
      return sprite;
    });
    const trailPositions = new Float32Array(MAX_PROJECTILES * 6);
    const trailGeometry = new THREE.BufferGeometry();
    trailGeometry.setAttribute("position", new THREE.BufferAttribute(trailPositions, 3));
    const trails = new THREE.LineSegments(trailGeometry, new THREE.LineBasicMaterial({ color: "#ffd9a0", transparent: true, opacity: 0.85 }));
    trails.frustumCulled = false;
    scene.add(trails);
    // gun rounds: a streak flying from the gun to where it landed
    const tracers: { from: THREE.Vector3; to: THREE.Vector3; born: number; color: THREE.Color }[] = [];
    const tracerPositions = new Float32Array(MAX_TRACERS * 6);
    const tracerColors = new Float32Array(MAX_TRACERS * 6);
    const tracerGeometry = new THREE.BufferGeometry();
    tracerGeometry.setAttribute("position", new THREE.BufferAttribute(tracerPositions, 3));
    tracerGeometry.setAttribute("color", new THREE.BufferAttribute(tracerColors, 3));
    const tracerLines = new THREE.LineSegments(tracerGeometry, new THREE.LineBasicMaterial({ vertexColors: true }));
    tracerLines.frustumCulled = false;
    scene.add(tracerLines);
    // flashes, fireballs and smoke: spheres that grow and fade (a few reused)
    const ball = new THREE.IcosahedronGeometry(1, 2);
    const bursts: { mesh: THREE.Mesh<THREE.IcosahedronGeometry, THREE.MeshBasicMaterial>; born: number; life: number; from: number; to: number; rise: number; y: number; opacity: number }[] = [];
    function burst(at: THREE.Vector3, color: string, from: number, to: number, life: number, opacity: number, rise = 0, additive = true) {
      const now = performance.now();
      let entry = bursts.find((each) => now - each.born > each.life);
      if (!entry) {
        if (bursts.length >= MAX_BURSTS) return;
        const mesh = new THREE.Mesh(ball, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }));
        mesh.renderOrder = 5;
        scene.add(mesh);
        entry = { mesh, born: 0, life: 0, from: 0, to: 0, rise: 0, y: 0, opacity: 0 };
        bursts.push(entry);
      }
      entry.mesh.material.color.set(color);
      entry.mesh.material.blending = additive ? THREE.AdditiveBlending : THREE.NormalBlending;
      entry.mesh.position.copy(at);
      Object.assign(entry, { born: now, life, from, to, rise, y: at.y, opacity });
      entry.mesh.visible = true;
    }
    /** an explosion of `size` (0…1) at a point: a flash, a fireball, smoke rising */
    function explosion(at: THREE.Vector3, size: number) {
      if (size <= 0) return;
      // (sized for units drawn 5 times life size)
      burst(at, "#fff3c4", 3 + 5 * size, 8 + 16 * size, 160, 1);
      burst(at, "#ff8a2a", 3 + 5 * size, 10 + 25 * size, 500 + 500 * size, 0.9);
      burst(at, "#4a4a46", 5 + 6 * size, 14 + 30 * size, 1600 + 1400 * size, 0.45, 20 + 40 * size, false);
    }
    /** a shot that missed: a puff of dust */
    const dust = (at: THREE.Vector3) => burst(at, "#8f8566", 2, 9, 700, 0.45, 5, false);
    /** a gun's flash */
    const flash = (at: THREE.Vector3, size: number) => burst(at, "#ffe9a8", 2 + 3 * size, 6 + 12 * size, 120, 1);
    /** a point of the battle (its height above sea level, `y`, kept above the ground drawn taller) */
    function point(world: World, x: number, z: number, y: number | null, above = 0): THREE.Vector3 {
      const ground = heightAt(world.map, x, z);
      return new THREE.Vector3(sx(x), sy(ground) + (y === null ? above : y - ground), sz(z));
    }
    const hearing = (at: THREE.Vector3) => camera.position.distanceTo(at);

    /** What fired and what landed since the last frame: flashes, tracers, explosions, sounds. */
    function events(world: World, fogged: boolean) {
      const unseen = (side: Side, shooter: number) => fogged && side === "red" && world.seen.blue[shooter] !== 1;
      // missiles and shells that left: a flash, a sound
      for (const flight of world.flights) {
        if (seenFlights.has(flight)) continue;
        seenFlights.add(flight);
        const shooter = world.units[flight.shooter];
        const weapon = shooter && statsOf(shooter).weapons[flight.weapon];
        if (!weapon || unseen(flight.side, flight.shooter)) continue;
        const from = point(world, flight.fromX, flight.fromZ, flight.fromY);
        flash(from, weapon.indirect ? 1 : 0.5);
        sounds.fire(fireSoundOf(weapon), hearing(from));
      }
      // what landed: a gun's round fired and landed in the same step (a tracer, its sound); then its effect
      for (const shot of world.shots) {
        if (seenShots.has(shot)) continue;
        seenShots.add(shot);
        const shooter = world.units[shot.shooter];
        const weapon = shooter && statsOf(shooter).weapons.find((each) => each.name === shot.weapon);
        if (!weapon) continue;
        const from = point(world, shot.fromX, shot.fromZ, shot.fromY);
        const to = point(world, shot.toX, shot.toZ, shot.toY);
        if (shot.flight < DT && !unseen(shot.side, shot.shooter)) {
          flash(from, weapon.damage >= 100 ? 0.6 : 0.2);
          sounds.fire(fireSoundOf(weapon), hearing(from));
          if (tracers.length >= MAX_TRACERS) tracers.shift();
          tracers.push({ from, to, born: performance.now(), color: new THREE.Color(shot.side === "blue" ? "#bfe0ff" : "#ffc4b8") });
        }
        const size = blastSizeOf(weapon, shot.hit);
        if (size > 0) {
          explosion(to, size);
          if (size >= 0.3) sounds.explode(size, hearing(to));
        } else if (!shot.hit && weapon.class !== "bullet") dust(to);
      }
    }

    /** Missiles and shells where they are now, tracers, and the bursts growing and fading. */
    function animateEffects(world: World, alpha: number, fogged: boolean) {
      const now = performance.now();
      // battle time now, between the last step and the next (as the units are drawn)
      const t = world.time - DT * (1 - alpha);
      let shown = 0;
      for (const flight of world.flights) {
        if (shown >= MAX_PROJECTILES) break;
        if (fogged && flight.side === "red" && world.seen.blue[flight.shooter] !== 1) continue;
        const shooter = world.units[flight.shooter];
        const weapon = shooter && statsOf(shooter).weapons[flight.weapon];
        if (!weapon) continue;
        const span = Math.max(1e-6, flight.arrives - flight.launched);
        const p = Math.min(1, Math.max(0, (t - flight.launched) / span));
        const from = point(world, flight.fromX, flight.fromZ, flight.fromY);
        const target = flight.target >= 0 ? world.units[flight.target] : undefined;
        const to = target ? point(world, target.x, target.z, null, statsOf(target).air ? FLIGHT_HEIGHT + 2 : 2) : point(world, flight.x, flight.z, null, 1);
        const d = from.distanceTo(to);
        // a shell arcs high (a howitzer fires up), a missile a little
        const arc = weapon.indirect ? d * 0.35 : weapon.guidance !== "none" ? 4 + d * 0.015 : 0;
        const at = (q: number) => new THREE.Vector3().lerpVectors(from, to, q).add(new THREE.Vector3(0, arc * 4 * q * (1 - q), 0));
        const here = at(p);
        const behind = at(Math.max(0, p - (weapon.indirect ? 0.03 : 0.06)));
        const sprite = projectiles[shown]!;
        sprite.visible = true;
        sprite.position.copy(here);
        sprite.scale.setScalar(weapon.indirect ? 0.007 : 0.009);
        trailPositions.set([behind.x, behind.y, behind.z, here.x, here.y, here.z], shown * 6);
        shown += 1;
      }
      for (let index = shown; index < MAX_PROJECTILES; index += 1) projectiles[index]!.visible = false;
      trailGeometry.setDrawRange(0, shown * 2);
      trails.visible = shown > 0;
      trailGeometry.attributes.position!.needsUpdate = true;

      let streaks = 0;
      for (const tracer of tracers) {
        const age = (now - tracer.born) / TRACER_MS;
        if (age >= 1 || streaks >= MAX_TRACERS) continue;
        const head = new THREE.Vector3().lerpVectors(tracer.from, tracer.to, Math.min(1, age * 1.2));
        const tail = new THREE.Vector3().lerpVectors(tracer.from, tracer.to, Math.max(0, age * 1.2 - 0.25));
        tracerPositions.set([tail.x, tail.y, tail.z, head.x, head.y, head.z], streaks * 6);
        tracerColors.set([tracer.color.r * 0.4, tracer.color.g * 0.4, tracer.color.b * 0.4, tracer.color.r, tracer.color.g, tracer.color.b], streaks * 6);
        streaks += 1;
      }
      while (tracers.length && now - tracers[0]!.born > TRACER_MS) tracers.shift();
      tracerGeometry.setDrawRange(0, streaks * 2);
      tracerLines.visible = streaks > 0;
      tracerGeometry.attributes.position!.needsUpdate = true;
      tracerGeometry.attributes.color!.needsUpdate = true;

      for (const entry of bursts) {
        const age = (now - entry.born) / entry.life;
        entry.mesh.visible = age < 1;
        if (age >= 1) continue;
        const grow = 1 - (1 - age) * (1 - age);
        entry.mesh.scale.setScalar(entry.from + (entry.to - entry.from) * grow);
        entry.mesh.position.y = entry.y + entry.rise * age;
        entry.mesh.material.opacity = entry.opacity * (1 - age);
      }
    }

    function buildMap(world: World) {
      disposeTree(mapGroup);
      mapGroup.clear();
      const map = world.map;
      ground = terrain(map);
      mapGroup.add(ground);
      // the sight's tint: the ground's own shape (so it follows the slopes), drawn over it
      sightLayer = new THREE.Mesh(
        ground.geometry.clone(),
        new THREE.MeshBasicMaterial({ map: sightTexture, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      );
      sightLayer.renderOrder = 1;
      mapGroup.add(sightLayer);
      sightAt = -Infinity;
      for (const building of map.buildings) {
        const width = building.x1 - building.x0;
        const depth = building.z1 - building.z0;
        // its walls go down past the lowest corner's ground (`base`): the rest is hidden in the slope
        const top = sy(building.base) + building.height;
        const bottom = sy(building.base) - 30;
        const block = new THREE.Mesh(new THREE.BoxGeometry(width, top - bottom, depth), new THREE.MeshStandardMaterial({ color: "#8b9098", roughness: 0.9 }));
        block.position.set(sx(building.x0 + width / 2), (top + bottom) / 2, sz(building.z0 + depth / 2));
        mapGroup.add(block);
      }
      zoneWalls = world.zones.map((zone) => {
        const base = sy(heightAt(map, zone.x, zone.z));
        const wall = new THREE.Mesh(
          new THREE.CylinderGeometry(zone.r, zone.r, ZONE_WALL, 64, 1, true),
          new THREE.MeshBasicMaterial({ color: NEUTRAL, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }),
        );
        wall.position.set(sx(zone.x), base + ZONE_WALL / 2, sz(zone.z));
        mapGroup.add(wall);
        // its edge on the ground, following the slope
        const ring = Array.from({ length: 65 }, (_, k) => {
          const a = (k / 64) * Math.PI * 2;
          const x = zone.x + Math.cos(a) * zone.r;
          const z = zone.z + Math.sin(a) * zone.r;
          return new THREE.Vector3(sx(x), sy(heightAt(map, x, z)) + 1, sz(z));
        });
        mapGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(ring), new THREE.LineBasicMaterial({ color: "#d9d7cc" })));
        return wall;
      });
      shownMap = map;
    }

    function buildUnits(world: World) {
      disposeTree(unitGroup);
      unitGroup.clear();
      marks = world.units.map(markOf);
      shownWorld = world;
    }

    /** A unit drawn: its model, its icon, its bars, and (blue's) its order. */
    function markOf(unit: Unit): UnitMark {
        const group = new THREE.Group();
        const model = buildModel(unit.side, unit.kind, SIDE_COLOR[unit.side]);
        model.group.scale.setScalar(UNIT_SCALE);
        group.add(model.group);
        let shadow: THREE.Mesh | null = null;
        if (statsOf(unit).air) {
          model.group.position.y = FLIGHT_HEIGHT;
          shadow = new THREE.Mesh(new THREE.CircleGeometry(20, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: "#000000", transparent: true, opacity: 0.3, depthWrite: false }));
          shadow.position.y = 0.6;
          group.add(shadow);
        }
        const icon = new THREE.Sprite(new THREE.SpriteMaterial({ map: iconTexture(unit.side, unit.kind), depthTest: false, transparent: true, sizeAttenuation: false }));
        icon.scale.setScalar(0.022);
        icon.position.y = (statsOf(unit).air ? FLIGHT_HEIGHT : 0) + 22;
        icon.renderOrder = 2;
        group.add(icon);
        const bar = (lift: number, color: string): Bar => {
          const back = new THREE.Sprite(barBack);
          back.scale.set(BAR_W, BAR_H, 1);
          back.center.set(0.5, -lift / BAR_H);
          const fill = new THREE.Sprite(new THREE.SpriteMaterial({ color, depthTest: false, sizeAttenuation: false }));
          for (const sprite of [back, fill]) {
            sprite.position.y = icon.position.y;
            sprite.renderOrder = 3;
            group.add(sprite);
          }
          fill.renderOrder = 4;
          const made = { back, fill, lift };
          setBar(made, 1);
          return made;
        };
        // the life bar on top, the ammo bar under it (just over the icon)
        const hasAmmo = ammoShare(unit) !== null;
        const ammo = hasAmmo ? bar(ICON / 2 + 0.0016, "#f5c542") : null;
        const lifeLift = ICON / 2 + 0.0016 + (hasAmmo ? BAR_H + 0.0012 : 0);
        const life = bar(lifeLift, "#5fd16a");
        // a unit's order over its bars: blue's, and red's under self-play (#474; red's rules give none)
        let order: OrderLabel | null = null;
        {
          const canvas = document.createElement("canvas");
          canvas.width = ORDER_PX.w;
          canvas.height = ORDER_PX.h;
          const texture = new THREE.CanvasTexture(canvas);
          texture.colorSpace = THREE.SRGBColorSpace;
          const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, sizeAttenuation: false }));
          sprite.scale.set(ORDER_W, ORDER_H, 1);
          sprite.center.set(0.5, -(lifeLift + BAR_H + 0.0008) / ORDER_H);
          sprite.position.y = icon.position.y;
          sprite.renderOrder = 4;
          group.add(sprite);
          order = { sprite, canvas, texture, text: "" };
        }
        unitGroup.add(group);
        return { unit, kind: unit.kind, reserve: unit.reserve, group, model, shadow, icon, life, ammo, hp: unit.hp, order };
    }

    /**
     * What blue's units see from where they are, their sights' height, out to their sight's reach (a vehicle's
     * roof made out): blue for all of them, amber for the one whose network is shown. The hills and the blocks hide.
     */
    function drawSight(world: World) {
      sightGrid.fill(0);
      const selected = $lite.getValue().selected;
      for (const unit of world.units) {
        if (unit.side !== "blue" || !onField(unit)) continue;
        const stats = statsOf(unit);
        const mark = unit.slot === selected ? 3 : 1;
        viewshed(world.map, unit.x, unit.z, altitude(world, unit) + stats.eye, Math.min(stats.sight, 2900), sightGrid, mark);
      }
      for (let cell = 0; cell < sightGrid.length; cell += 1) {
        const flags = sightGrid[cell]!;
        const at = cell * 4;
        if (flags & 2) sightPixels.set([245, 197, 66, 80], at);
        else if (flags & 1) sightPixels.set([90, 160, 240, 55], at);
        else sightPixels.set([0, 0, 0, 0], at);
      }
      sightTexture.needsUpdate = true;
    }

    function draw(seconds: number) {
      const world = liteWatchWorld();
      if (!world) return;
      if (world.map !== shownMap) buildMap(world);
      if (world !== shownWorld) buildUnits(world);
      const alpha = liteWatchAlpha();
      const blueView = $lite.getValue().watch.blueView;
      const fogged = world.fog && blueView;
      const showOrders = $lite.getValue().watch.showOrders;
      const selfPlay = $lite.getValue().config.opponent === "self";
      ground?.material.color.set(fogged ? "#b8bdb4" : "#ffffff");
      if (sightLayer) sightLayer.visible = blueView;
      const now = performance.now();
      if (blueView && now - sightAt > 400) {
        sightAt = now;
        drawSight(world);
      }
      const { sound, playing } = $lite.getValue().watch;
      sounds.setEnabled(sound && playing);
      events(world, fogged);
      animateEffects(world, alpha, fogged);

      world.zones.forEach((zone, index) => {
        const wall = zoneWalls[index];
        if (!wall) return;
        const towards = zone.progress >= 0 ? sideColors.blue : sideColors.red;
        wall.material.color.copy(NEUTRAL).lerp(towards, Math.min(1, Math.abs(zone.progress)));
        wall.material.opacity = zone.owner ? 0.55 : 0.3;
      });

      for (let index = 0; index < marks.length; index += 1) {
        let mark = marks[index]!;
        // a reinforcement bought (#470): drawn again as what it is now
        if (mark.reserve !== mark.unit.reserve || mark.kind !== mark.unit.kind) {
          unitGroup.remove(mark.group);
          disposeTree(mark.group);
          mark.order?.texture.dispose();
          mark = markOf(mark.unit);
          marks[index] = mark;
        }
        const { unit, group, model, shadow, icon, life, ammo } = mark;
        // under the fog view, a red unit blue doesn't see isn't drawn (its wreck is, once seen dead: wrecks stay);
        // a reinforcement not bought yet isn't there
        group.visible = !unit.reserve && unit.aboard < 0 && (!fogged || unit.side === "blue" || !unit.alive || world.seen.blue[unit.id] === 1);
        const x = unit.alive ? unit.px + (unit.x - unit.px) * alpha : unit.x;
        const z = unit.alive ? unit.pz + (unit.z - unit.pz) * alpha : unit.z;
        group.position.set(sx(x), sy(heightAt(world.map, x, z)), sz(z));
        icon.visible = unit.alive;
        for (const bar of [life, ammo]) {
          if (!bar) continue;
          bar.back.visible = unit.alive;
          bar.fill.visible = unit.alive;
        }
        const share = Math.max(0, unit.hp) / statsOf(unit).hp;
        setBar(life, share);
        (life.fill.material as THREE.SpriteMaterial).color.copy(lifeColor.copy(dying).lerp(healthy, share));
        if (ammo) setBar(ammo, ammoShare(unit) ?? 0);
        if (mark.order) {
          const given = world.orders[unit.side][KINDS.indexOf(unit.kind)];
          mark.order.sprite.visible = unit.alive && showOrders && (unit.side === "blue" || selfPlay) && Boolean(given);
          if (given && mark.order.sprite.visible) drawOrder(mark.order, given);
        }
        // a hit since the last frame: how much it took, rising over it (not over an enemy blue doesn't see)
        if (unit.hp < mark.hp - 0.05 && group.visible) {
          const taken = Math.round(mark.hp - Math.max(0, unit.hp));
          const top = group.position.y + icon.position.y;
          if (unit.alive) pop(`−${taken}`, unit.side === "blue" ? "#ff9b9b" : "#ffd27a", group.position.x, top, group.position.z);
          else {
            pop(taken > 0 ? `−${taken} destroyed` : "destroyed", "#ffffff", group.position.x, top, group.position.z);
            // a unit destroyed: the biggest explosion, and its sound
            const at = new THREE.Vector3(group.position.x, group.position.y + (statsOf(unit).air ? FLIGHT_HEIGHT : 3), group.position.z);
            explosion(at, 1);
            sounds.explode(1, hearing(at));
          }
        }
        mark.hp = unit.hp;
        group.rotation.y = -unit.heading;
        for (const { part, spin } of model.rotors) part.rotation.y += spin * seconds * (unit.alive ? 25 : 0);
        if (!unit.alive) {
          model.paint.color.copy(WRECK);
          model.group.scale.set(UNIT_SCALE, UNIT_SCALE * 0.5, UNIT_SCALE);
          if (statsOf(unit).air) model.group.position.y = 1;
          if (shadow) shadow.visible = false;
        } else {
          // fades towards the wreck's grey as it's hurt
          model.paint.color.set(SIDE_COLOR[unit.side]).lerp(WRECK, 0.6 * (1 - unit.hp / statsOf(unit).hp));
        }
      }

      for (const entry of pops) {
        const age = (performance.now() - entry.born) / POP_MS;
        entry.sprite.visible = age < 1;
        if (age >= 1) continue;
        entry.sprite.position.y = entry.y + POP_RISE * age;
        (entry.sprite.material as THREE.SpriteMaterial).opacity = 1 - age * age;
      }

      const selected = $lite.getValue().selected;
      const chosen = marks.find(({ unit }) => unit.side === "blue" && unit.slot === selected);
      marker.visible = Boolean(chosen?.unit.alive);
      if (chosen) marker.position.set(chosen.group.position.x, chosen.group.position.y + (chosen.unit.aboard >= 0 ? 12 : 1.5), chosen.group.position.z);
      pathLine.visible = Boolean(chosen?.unit.alive && chosen.unit.aboard < 0);
      if (chosen && pathLine.visible) {
        const goal = goalOf(world, chosen.unit);
        const air = statsOf(chosen.unit).air;
        const points: [number, number][] = air
          ? [
              [chosen.unit.x, chosen.unit.z],
              [goal.x, goal.z],
            ]
          : pathTo(world.map, world.nav, chosen.unit.x, chosen.unit.z, goal.x, goal.z, PATH_POINTS - 2);
        const count = Math.min(points.length, PATH_POINTS);
        for (let i = 0; i < count; i += 1) {
          const [px, pz] = points[i]!;
          pathPositions.set([sx(px), sy(heightAt(world.map, px, pz)) + (air ? FLIGHT_HEIGHT : 3), sz(pz)], i * 3);
        }
        pathGeometry.attributes.position!.needsUpdate = true;
        pathGeometry.setDrawRange(0, count);
      }

      let lines = 0;
      let rings = 0;
      for (const { shot, age } of liteWatchShots()) {
        // a red shot blue doesn't see the shooter of: only its blast shows
        const unseen = fogged && shot.side === "red" && world.seen.blue[shot.shooter] !== 1;
        // faint: the projectile and its tracer show the shot, the line where it came from
        const color = new THREE.Color().copy(sideColors[shot.side]).lerp(sky, 0.45 + 0.55 * age);
        if (shot.hit) color.lerp(white, 0.3 * (1 - age));
        if (lines < MAX_SHOTS && !unseen) {
          const o = lines * 6;
          // (the heights above the ground stay true: only the ground is drawn taller)
          const fromGround = heightAt(world.map, shot.fromX, shot.fromZ);
          const toGround = heightAt(world.map, shot.toX, shot.toZ);
          shotPositions.set([sx(shot.fromX), sy(fromGround) + (shot.fromY - fromGround), sz(shot.fromZ), sx(shot.toX), sy(toGround) + (shot.toY - toGround), sz(shot.toZ)], o);
          shotColors.set([color.r, color.g, color.b, color.r, color.g, color.b], o);
          lines += 1;
        }
        if (shot.splash > 0 && rings < MAX_BLASTS) {
          const ring = blasts[rings]!;
          ring.visible = true;
          ring.position.set(sx(shot.toX), sy(heightAt(world.map, shot.toX, shot.toZ)) + 2, sz(shot.toZ));
          ring.scale.setScalar(shot.splash * (0.3 + 0.7 * age));
          ring.material.opacity = 1 - age;
          rings += 1;
        }
      }
      shotGeometry.setDrawRange(0, lines * 2);
      // (nothing to draw: not drawn at all, WebGPU warns of an empty draw)
      shotLines.visible = lines > 0;
      shotGeometry.attributes.position!.needsUpdate = true;
      shotGeometry.attributes.color!.needsUpdate = true;
      for (let index = rings; index < MAX_BLASTS; index += 1) blasts[index]!.visible = false;
    }

    const resize = () => {
      const width = box.clientWidth;
      const height = box.clientHeight;
      if (!width || !height) return;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(box);
    resize();

    // a click (not a drag) on one of blue's units shows its network
    const raycaster = new THREE.Raycaster();
    let downAt: [number, number] | null = null;
    const onDown = (event: PointerEvent) => {
      downAt = [event.clientX, event.clientY];
    };
    const onUp = (event: PointerEvent) => {
      if (!downAt || Math.hypot(event.clientX - downAt[0], event.clientY - downAt[1]) > 5) return;
      const rect = surface.getBoundingClientRect();
      raycaster.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1), camera);
      const blue = marks.filter(({ unit, group }) => unit.side === "blue" && unit.alive && group.visible);
      const hit = raycaster.intersectObjects(
        blue.map(({ group }) => group),
        true,
      )[0];
      if (!hit) return;
      const mark = blue.find(({ group }) => {
        let at: THREE.Object3D | null = hit.object;
        while (at && at !== group) at = at.parent;
        return at === group;
      });
      if (mark) selectLiteUnit(mark.unit.slot);
    };
    surface.addEventListener("pointerdown", onDown);
    surface.addEventListener("pointerup", onUp);

    // a double click on a unit (either side's, a wreck too): the camera glides to it and follows it; on the ground,
    // back to the whole field. Turning or zooming the view by hand lets it go.
    const OVERVIEW = { target: new THREE.Vector3(0, 0, 0), camera: new THREE.Vector3(0, 1600, 1900) };
    const CLOSE = 170;
    let follow: UnitMark | null = null;
    let glide: { fromTarget: THREE.Vector3; toTarget: THREE.Vector3; fromCamera: THREE.Vector3; toCamera: THREE.Vector3; started: number } | null = null;
    const focusOf = (mark: UnitMark) => mark.group.position.clone().add(new THREE.Vector3(0, statsOf(mark.unit).air ? FLIGHT_HEIGHT : 4, 0));
    function glideTo(target: THREE.Vector3, cameraAt: THREE.Vector3) {
      glide = { fromTarget: controls.target.clone(), toTarget: target, fromCamera: camera.position.clone(), toCamera: cameraAt, started: performance.now() };
    }
    const onDouble = (event: MouseEvent) => {
      const rect = surface.getBoundingClientRect();
      raycaster.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1), camera);
      const shown = marks.filter(({ group }) => group.visible);
      const hit = raycaster.intersectObjects(
        shown.map(({ group }) => group),
        true,
      )[0];
      const mark =
        hit &&
        shown.find(({ group }) => {
          let at: THREE.Object3D | null = hit.object;
          while (at && at !== group) at = at.parent;
          return at === group;
        });
      if (mark) {
        follow = mark;
        const target = focusOf(mark);
        // from where the camera looks now, closer
        const direction = camera.position.clone().sub(controls.target).normalize();
        if (direction.y < 0.35) direction.setY(0.35).normalize();
        glideTo(target, target.clone().add(direction.multiplyScalar(CLOSE)));
      } else {
        follow = null;
        glideTo(OVERVIEW.target.clone(), OVERVIEW.camera.clone());
      }
    };
    surface.addEventListener("dblclick", onDouble);
    // the person takes the view: no more gliding or following
    controls.addEventListener("start", () => {
      follow = null;
      glide = null;
    });
    /** Each frame: the glide under way, or the followed unit kept in the middle (the camera moving with it). */
    function steerCamera() {
      // a new battle: its units aren't the one followed
      if (follow && !marks.includes(follow)) follow = null;
      if (glide) {
        const t = Math.min(1, (performance.now() - glide.started) / 700);
        const eased = t * t * (3 - 2 * t);
        // a followed unit moves while the camera glides: aim at where it is now
        const toTarget = follow ? focusOf(follow) : glide.toTarget;
        const shift = toTarget.clone().sub(glide.toTarget);
        controls.target.lerpVectors(glide.fromTarget, toTarget, eased);
        camera.position.lerpVectors(glide.fromCamera, glide.toCamera.clone().add(shift), eased);
        if (t >= 1) glide = null;
        return;
      }
      if (follow) {
        const delta = focusOf(follow).sub(controls.target);
        controls.target.add(delta);
        camera.position.add(delta);
      }
    }

    let last = performance.now();
    const tick = (now: number) => {
      const seconds = Math.min(0.25, (now - last) / 1000);
      advanceLiteWatch((now - last) / 1000);
      last = now;
      draw(seconds);
      steerCamera();
      controls.update();
      renderer.render(scene, camera);
    };
    // the GPU device comes asynchronously: draw once it's there (WebGPU, or WebGL 2 without it)
    renderer
      .init()
      .then(() => {
        if (disposed) return;
        box.dataset.backend = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? "webgpu" : "webgl";
        last = performance.now();
        void renderer.setAnimationLoop(tick);
      })
      .catch(() => {
        if (!disposed) box.dataset.failed = "true";
      });

    return () => {
      disposed = true;
      void renderer.setAnimationLoop(null);
      surface.removeEventListener("pointerdown", onDown);
      surface.removeEventListener("pointerup", onUp);
      surface.removeEventListener("dblclick", onDouble);
      observer.disconnect();
      controls.dispose();
      disposeTree(scene);
      sightTexture.dispose();
      glow.dispose();
      ball.dispose();
      sounds.dispose();
      for (const entry of pops) entry.texture.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <div ref={holder} className="group relative aspect-[16/10] w-full overflow-hidden rounded-lg bg-[#0d1418]">
      <canvas ref={canvas} role="img" aria-label={label} className="block size-full touch-none" />
      <p className="absolute inset-0 hidden items-center justify-center p-4 text-center text-sm text-muted-foreground group-data-[failed=true]:flex">
        This browser can&apos;t draw 3D (neither WebGPU nor WebGL): the training still runs.
      </p>
      <span className="pointer-events-none absolute right-2 bottom-2 hidden rounded bg-black/50 px-1.5 py-0.5 text-[10px] text-white/80 group-data-[backend=webgpu]:inline">
        WebGPU
      </span>
      <span
        className="pointer-events-none absolute right-2 bottom-2 hidden rounded bg-black/50 px-1.5 py-0.5 text-[10px] text-white/80 group-data-[backend=webgl]:inline"
        title="This browser has no WebGPU: drawn with WebGL 2"
      >
        WebGL 2
      </span>
    </div>
  );
}
