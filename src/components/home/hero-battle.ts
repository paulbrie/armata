import { DEFAULT_REWARDS } from "@/lib/lite/defaults";
import { FIELD } from "@/lib/lite/map";
import { scriptedAction } from "@/lib/lite/scripted";
import { createWorld, step, type Action, type World } from "@/lib/lite/sim";
import { DEFAULT_ROSTER, type Side } from "@/lib/lite/units";

/**
 * The home page's battle (#584): the lite simulator (`src/lib/lite`, #469) playing one battle in the visitor's browser,
 * both sides on its plain rules (`scripted.ts`), under fog of war, without credits. Nothing is loaded and nothing sent:
 * a map seed is the whole battle. Pure, so the view only draws.
 */

/** Seconds of battle per second on screen (a 5 min battle in about 40 s) */
export const HERO_SPEED = 8;
/** Seconds of battle a battle is played for */
export const HERO_DURATION = 300;
/** Seconds the end stays on screen before the next map */
export const HERO_END_HOLD_S = 4;
/** Where a still picture (reduced motion) is taken: once the two sides have met */
export const HERO_STILL_AT_S = 120;

export interface HeroBattle {
  world: World;
  /** one step of the simulator (`DT` seconds of battle) */
  advance(): void;
}

export function createHeroBattle(mapSeed: number): HeroBattle {
  const world = createWorld({
    mapSeed,
    seed: mapSeed,
    duration: HERO_DURATION,
    blue: DEFAULT_ROSTER,
    red: DEFAULT_ROSTER,
    rewards: DEFAULT_REWARDS,
    fog: true,
  });
  const actions: Action[] = world.units.map(() => ({ mx: 0, mz: 0, ride: 0 }));
  return {
    world,
    advance() {
      if (world.over) return;
      for (const unit of world.units) actions[unit.id] = scriptedAction(world, unit);
      step(world, actions);
    },
  };
}

/** A map to play: a seed of the simulator's own maps' range, never the one just played. */
export function nextHeroSeed(random: () => number, previous?: number): number {
  for (;;) {
    const seed = 1 + Math.floor(random() * 9999);
    if (seed !== previous) return seed;
  }
}

export interface HeroTally {
  /** units each side still has */
  left: Record<Side, number>;
  /** units each side started with */
  start: Record<Side, number>;
  /** zones each side holds */
  zones: Record<Side, number>;
}

export function heroTally(world: World): HeroTally {
  const tally: HeroTally = { left: { blue: 0, red: 0 }, start: { blue: 0, red: 0 }, zones: { blue: 0, red: 0 } };
  for (const unit of world.units) {
    if (unit.reserve) continue;
    tally.start[unit.side] += 1;
    if (unit.alive) tally.left[unit.side] += 1;
  }
  for (const zone of world.zones) if (zone.owner) tally.zones[zone.owner] += 1;
  return tally;
}

/** Who won, once it's over: the side that destroyed more than it lost; even, the one that held zones longer; null: a draw. */
export function heroWinner(world: World): Side | null {
  const { left, start } = heroTally(world);
  const lostBlue = start.blue - left.blue;
  const lostRed = start.red - left.red;
  if (lostBlue !== lostRed) return lostRed > lostBlue ? "blue" : "red";
  if (world.score.blue !== world.score.red) return world.score.blue > world.score.red ? "blue" : "red";
  return null;
}

/** What the picture shows: a square of the field (metres), centred on (x, z). */
export interface HeroCamera {
  x: number;
  z: number;
  span: number;
}

/** The narrowest square shown (a 2 km field: the units would be specks on the whole of it) */
export const HERO_MIN_SPAN = 800;
const HERO_MARGIN = 220;

/** The square that holds every unit still standing, with room round it, never past the field's edges. */
export function heroFrame(world: World): HeroCamera {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const unit of world.units) {
    if (!unit.alive || unit.reserve) continue;
    x0 = Math.min(x0, unit.x);
    x1 = Math.max(x1, unit.x);
    z0 = Math.min(z0, unit.z);
    z1 = Math.max(z1, unit.z);
  }
  if (x0 > x1) return { x: FIELD / 2, z: FIELD / 2, span: FIELD };
  const span = Math.min(FIELD, Math.max(HERO_MIN_SPAN, x1 - x0 + HERO_MARGIN * 2, z1 - z0 + HERO_MARGIN * 2));
  const clamp = (centre: number) => Math.min(FIELD - span / 2, Math.max(span / 2, centre));
  return { x: clamp((x0 + x1) / 2), z: clamp((z0 + z1) / 2), span };
}

/** A step of the camera toward `to` (`k`: the share of the way, 0…1), so it glides rather than jumps. */
export const easeCamera = (from: HeroCamera, to: HeroCamera, k: number): HeroCamera => ({
  x: from.x + (to.x - from.x) * k,
  z: from.z + (to.z - from.z) * k,
  span: from.span + (to.span - from.span) * k,
});
