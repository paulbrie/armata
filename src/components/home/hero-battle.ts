import { createBrainRunner, forward, upgradeParams } from "@/lib/lite/brain";
import {
  commanderFeatures,
  commandsNow,
  COMMANDER_FEATURES,
  COMMANDER_NET,
  COMMANDER_OUTPUT_NAMES,
  createCommanderRunner,
  scriptedPurchase,
} from "@/lib/lite/commander";
import { DEFAULT_REWARDS } from "@/lib/lite/defaults";
import { FIELD, seededRandom } from "@/lib/lite/map";
import { scriptedAction } from "@/lib/lite/scripted";
import { buy, createWorld, step, type Action, type Order, type Unit, type World } from "@/lib/lite/sim";
import { createSlots, shapeOf, slotKinds, type LiteConfig } from "@/lib/lite/trainer";
import { armyWith, DEFAULT_ROSTER, KINDS, type Side, type UnitKind } from "@/lib/lite/units";
import type { TinyLiteSave as LiteSave } from "@/schemas/entities/lite";

/**
 * The home page's battle (#584): the lite simulator (`src/lib/lite`, #469) playing one battle in the visitor's browser,
 * under fog of war. Nothing is sent: a map seed (and the networks, when there are some) is the whole battle. Pure, so
 * the view only draws.
 * #667: with Armata's credits (each side buys reinforcements), and West by a save's networks when an admin shows one on
 * the home page (`/api/public/lite/home`): its units' and its commander's, whose decisions (every order that changes,
 * every purchase) are logged and whose network is drawn as it decides. Without one, both sides play the plain rules
 * (and buy as East does).
 * #669: two saves against each other (West and East), or one against the plain rules; each side's commander's decisions
 * logged apart; the speed the visitor's (`HERO_SPEEDS`).
 */

/** Seconds of battle per second on screen at first (a 5 min battle in about 40 s) */
export const HERO_SPEED = 8;
/** #669: the speeds the visitor may choose */
export const HERO_SPEEDS = [1, 2, 4, 8, 16] as const;
/** Seconds of battle a battle is played for */
export const HERO_DURATION = 300;
/** Seconds the end stays on screen before the next map */
export const HERO_END_HOLD_S = 4;
/** Where a still picture (reduced motion) is taken: once the two sides have met */
export const HERO_STILL_AT_S = 120;
/** Lines of the commander's log kept */
export const HERO_LOG_LINES = 40;

/** A side's networks for the home page's battle: a save's, fitted to it. */
export interface HeroNetworks {
  name: string;
  generation: number;
  config: LiteConfig;
  rewards: LiteSave["rewards"];
  /** by slot (`slotKinds`): the units', the reinforcements', the commander's */
  brains: Float32Array[];
}

/**
 * A save's networks for the home page's battle, or null when it can't play them all (no networks, or one of a size its
 * settings don't take: a fresh one would only wander). The battle is the home page's: its length, fog, credits, East on
 * its rules.
 */
export function heroNetworksOf(name: string, save: LiteSave): HeroNetworks | null {
  const config: LiteConfig = { ...save.config, duration: HERO_DURATION, fog: true, economy: true, opponent: "scripted" };
  const kinds = slotKinds(config);
  const used = new Map<string, number>();
  for (const kind of kinds) {
    const nth = used.get(kind) ?? 0;
    used.set(kind, nth + 1);
    const kept = save.slots.filter((slot) => slot.kind === kind)[nth];
    if (!kept || !upgradeParams(kept.params, config.hidden, shapeOf(kind))) return null;
  }
  const brains = createSlots(config, seededRandom(1), save.slots).map((slot) => slot.params);
  return { name, generation: save.generation, config, rewards: save.rewards, brains };
}

/** What a commander's network carried at its last decision (each layer's values). */
export interface HeroActivity {
  input: Float32Array;
  hidden: Float32Array;
  output: Float32Array;
}

/** A side's commander: its network and what it carried last. */
export interface HeroCommander {
  params: Float32Array;
  hidden: number;
  features: readonly string[];
  outputs: readonly string[];
  activity: HeroActivity | null;
}

/** A line of a commander's log: when (seconds of battle) and what. */
export interface HeroLogLine {
  time: number;
  text: string;
}

/** #669: a side of the battle: the networks it plays (null: the plain rules), its commander, its decisions. */
export interface HeroSide {
  networks: HeroNetworks | null;
  commander: HeroCommander | null;
  /** its commander's decisions, oldest first (at most `HERO_LOG_LINES`) */
  log: HeroLogLine[];
}

export interface HeroBattle {
  world: World;
  /** West (blue) and East (red) */
  sides: Record<Side, HeroSide>;
  /** one step of the simulator (`DT` seconds of battle) */
  advance(): void;
}

/** How a kind is called in the log */
export const HERO_KIND: Record<UnitKind, string> = { infantry: "Squads", tank: "Tanks", helicopter: "Helos", transport: "IFVs", artillery: "Guns" };

/** A stance in words: attack, balanced or survival, with its value */
export function stanceWords(stance: number): string {
  const word = stance > 0.2 ? "attack" : stance < -0.2 ? "survival" : "balanced";
  const shown = Math.round(stance * 10) / 10;
  return `${word} ${shown < 0 ? "−" : "+"}${Math.abs(shown).toFixed(1)}`;
}

const stanceBand = (stance: number) => (stance > 0.2 ? 1 : stance < -0.2 ? -1 : 0);
const zoneLetter = (zone: number) => String.fromCharCode(65 + zone);
/** A machine's name without what it carries ("US rifle squad (Javelin, Stinger)" → "US rifle squad") */
export const machineName = (side: Side, kind: UnitKind, world: World) => world.army[side][kind].name.split(" (")[0]!;

/**
 * The log lines for a side's new orders: a kind's when its zone changed or its stance moved to another band (attack,
 * balanced, survival); every kind the side fields the first time.
 */
export function orderLines(before: Order[] | null, after: Order[], fielded: ReadonlySet<UnitKind>): string[] {
  const lines: string[] = [];
  KINDS.forEach((kind, k) => {
    const order = after[k];
    if (!order || !fielded.has(kind)) return;
    const was = before?.[k];
    if (was && was.zone === order.zone && stanceBand(was.stance) === stanceBand(order.stance)) return;
    lines.push(`${HERO_KIND[kind]} → ${zoneLetter(order.zone)} · ${stanceWords(order.stance)}`);
  });
  return lines;
}

/** How a side plays: by networks (its units', its commander's), or by the plain rules (and buys as East's rules do). */
interface Player {
  side: Side;
  state: HeroSide;
  brains: Float32Array[] | null;
  decide: ((world: World, unit: Unit, params: Float32Array) => Action) | null;
  command: ((world: World, side: Side, params: Float32Array) => { orders: Order[]; bought: UnitKind | null }) | null;
  input: Float32Array;
  scratch: Float32Array;
  out: Float32Array;
  orders: Order[] | null;
}

function playerOf(side: Side, networks: HeroNetworks | null, world: World): Player {
  const hidden = networks?.config.hidden ?? 0;
  const params = networks?.brains[world.roster[side] + KINDS.length];
  const commander: HeroCommander | null = params ? { params, hidden, features: COMMANDER_FEATURES, outputs: COMMANDER_OUTPUT_NAMES, activity: null } : null;
  return {
    side,
    state: { networks, commander, log: [] },
    brains: networks?.brains ?? null,
    decide: networks ? createBrainRunner(hidden) : null,
    command: networks ? createCommanderRunner(hidden) : null,
    input: new Float32Array(COMMANDER_NET.inputs),
    scratch: new Float32Array(hidden),
    out: new Float32Array(COMMANDER_NET.outputs),
    orders: null,
  };
}

/**
 * A battle on `mapSeed`: West (blue) by `west`'s networks, East (red) by `east`'s (#669: two saves against each other;
 * a network trained as West plays East seeing the field mirrored, as in self-play), either by the plain rules when null.
 * Each side fields its own save's roster; the machines are the first save's settings' (West's, else East's).
 */
export function createHeroBattle(mapSeed: number, west: HeroNetworks | null = null, east: HeroNetworks | null = null): HeroBattle {
  const world = createWorld({
    mapSeed,
    seed: mapSeed,
    duration: HERO_DURATION,
    blue: west?.config.blue ?? DEFAULT_ROSTER,
    red: east?.config.blue ?? DEFAULT_ROSTER,
    rewards: west?.rewards ?? east?.rewards ?? DEFAULT_REWARDS,
    fog: true,
    army: armyWith((west ?? east)?.config.units),
    economy: true,
  });
  const players: Record<Side, Player> = { blue: playerOf("blue", west, world), red: playerOf("red", east, world) };
  const actions: Action[] = world.units.map(() => ({ mx: 0, mz: 0, ride: 0 }));
  const bought = (player: Player, kind: UnitKind) =>
    say(player, world.time, `Buy ${machineName(player.side, kind, world)} · ${Math.round(world.credits[player.side])} cr`);

  return {
    world,
    sides: { blue: players.blue.state, red: players.red.state },
    advance() {
      if (world.over) return;
      if (commandsNow(world)) {
        // West decides first, then East (as a /lite match does)
        for (const player of [players.blue, players.red]) {
          const { commander } = player.state;
          if (player.command && commander) {
            // what the commander sees and carries now (the runner below sees the same)
            commanderFeatures(world, player.side, player.input);
            forward(commander.params, commander.hidden, player.input, player.scratch, player.out);
            commander.activity = { input: player.input.slice(), hidden: player.scratch.slice(), output: player.out.slice() };
            const decision = player.command(world, player.side, commander.params);
            world.orders[player.side] = decision.orders;
            const fielded = new Set(world.units.filter((unit) => unit.side === player.side && unit.alive && !unit.reserve).map((unit) => unit.kind));
            for (const line of orderLines(player.orders, decision.orders, fielded)) say(player, world.time, line);
            player.orders = decision.orders.map((order) => ({ ...order }));
            if (decision.bought) bought(player, decision.bought);
          } else {
            // the plain rules buy what answers what they know of the enemy
            const kind = scriptedPurchase(world, player.side);
            if (kind && buy(world, player.side, kind)) bought(player, kind);
          }
        }
      }
      for (const unit of world.units) {
        if (!unit.alive) continue;
        const player = players[unit.side];
        actions[unit.id] = player.decide && player.brains ? player.decide(world, unit, player.brains[unit.slot]!) : scriptedAction(world, unit);
      }
      step(world, actions);
    },
  };
}

function say(player: Player, time: number, text: string) {
  const { log } = player.state;
  log.push({ time, text });
  if (log.length > HERO_LOG_LINES) log.splice(0, log.length - HERO_LOG_LINES);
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
  /** each side's credits now (#667) */
  credits: Record<Side, number>;
}

export function heroTally(world: World): HeroTally {
  const tally: HeroTally = {
    left: { blue: 0, red: 0 },
    start: { blue: 0, red: 0 },
    zones: { blue: 0, red: 0 },
    credits: { blue: Math.floor(world.credits.blue), red: Math.floor(world.credits.red) },
  };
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
