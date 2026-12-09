import { z } from "zod";
import type { WireOrder } from "@/schemas/armata/orders";
import type { SimTickResult } from "@/schemas/armata/sim";
import { armoryOf } from "@/lib/armata/armory";
import type { ArmataGame } from "../armata/match";
import { inTreeLine, type CoverMap } from "../armata/cover";
import { seededRandom } from "../map";
import { kindsOf, type SimKind, type SimWeapon } from "./model";
import { EastAi } from "./east-ai";

/**
 * Lite Sim (#733): Armata's battle distilled, to try a training quickly before it runs on Armata's engine. The same
 * map (its zones, entries, houses and tree lines), the same catalogue (each unit's armour, weapons, sight and speed,
 * from the briefing) and the same rules of the match (credits, the preparation, capture, the score, holding every zone),
 * played in half-second steps on open ground, with no paths, no terrain, no projectiles. It speaks Armata's views and
 * orders (`ArmataGame`), so lite's seats and networks play it unchanged and a network trained here plays there.
 *
 * What it keeps, and how (the doctrine lists it too, `knowledge/lite-doctrine.md`):
 * - money: `credits_per_minute` from the fighting's start, `starting_minutes` of it at first, the AI's income bonus, a
 *   bounty for each unit destroyed (`BOUNTY` of its price; a supply unit's ×`supply_kill_factor`), half a price back on
 *   a refund; at most `max_units` on the field and on the way;
 * - zones: a side's ground units alone within a zone (its radius and `garrison_hold_m`) take it in `capture_s`; each
 *   zone held scores `victory_score / (majority_s × the majority)` a second; holding every zone with no enemy ground
 *   unit in one, or reaching `victory_score`, ends the match;
 * - seeing: a unit sees an enemy within its sight of that enemy's layer, less in a tree line or a house, through no smoke;
 *   its side fires at what any of its units see; shots fired are heard (a contact) within 2 km;
 * - fire: each weapon its own range, rate, ammunition, penetration against the armour it faces (front, side, rear, or
 *   the roof from above), damage, blast on squads; guided weapons hit more, moving shooters less, cover protects;
 * - kinds: squads ride carriers and occupy houses, artillery sets up and fires on what others see, air defence and
 *   jets fire at what flies, jets circle their spot with 180 s of fuel and leave, supply trucks mend and rearm.
 */

const DT = 0.5;
/** a hit's chance before range, movement and cover (direct, guided, indirect) */
const HIT = { direct: 0.45, guided: 0.85, indirect: 0.3 } as const;
/** the share of a unit's price its destroyer's side earns */
export const BOUNTY = 0.35;
/** the share of its price a refund brings back */
const REFUND = 0.5;
/** seconds a purchase takes to arrive once dispatched (a jet comes from farther) */
const ARRIVE_S = 3;
const JET_ARRIVE_S = 10;
const JET_FUEL_S = 180;
const JET_ORBIT_M = 500;
const SMOKE_S = 30;
const SMOKE_M = 30;
const SMOKE_CHARGES = 3;
const HEARD_M = 2000;
const CONTACT_S = 5;
const SUPPRESSED_S = 4;
const CLOSE_M = 30;
const SERVICE_M = 50;
const DEPLOY_S = 8;
const BOARD_M = 15;
const ENTER_M = 12;

interface Unit {
  id: number;
  side: string;
  owner: number;
  kind: SimKind;
  x: number;
  y: number;
  heading: number;
  hp: number;
  soldiers: number[];
  goal: [number, number] | null;
  attackMove: boolean;
  focus: number | null;
  moving: boolean;
  engagement: "fire_at_will" | "return_fire_only";
  deployed: boolean;
  deployLeftS: number;
  hold: { host: { id: number; kind: string }; phase: string } | null;
  boarding: number | null;
  entering: { id: number; point: [number, number] } | null;
  smoke: number;
  ammo: (number | null)[];
  cooldown: number[];
  target: number | null;
  firedS: number;
  hitS: number;
  attackers: Map<number, number>;
  fuelS: number | null;
  withdrawing: boolean;
  orbit: number;
}

interface Pending {
  id: number;
  side: string;
  owner: number;
  kind: string;
  carrier: string | null;
  destination: [number, number] | null;
  arriveS: number | null;
}

interface Player {
  index: number;
  id: string;
  side: string;
  faction: string | null;
  ai: boolean;
  ready: boolean;
  credits: number;
  bonus: number;
}

interface Objective {
  id: string;
  center: [number, number];
  radius: number;
  owner: string | null;
  capturing: string | null;
  progress: number;
  contested: boolean;
}

const BriefingSchema = z.object({
  players: z.array(z.object({ id: z.string(), side: z.string(), faction: z.string().nullable().optional(), controller: z.string().optional() })),
  map: z.object({ size: z.tuple([z.number(), z.number()]) }),
  rules: z.object({ tick_hz: z.number() }).loose(),
  match_rules: z
    .object({
      credits_per_minute: z.number().default(200),
      starting_minutes: z.number().default(5),
      preparation_s: z.number().default(60),
      max_units: z.number().default(30),
      dispatch_interval_s: z.number().default(1),
      capture_s: z.number().default(20),
      garrison_hold_m: z.number().default(25),
      majority_s: z.number().default(1800),
      victory_score: z.number().default(1000),
      supply_kill_factor: z.number().default(2),
    })
    .loose(),
  sites: z.object({
    entries: z.array(z.object({ side: z.string(), center: z.tuple([z.number(), z.number()]) })),
    objectives: z.array(z.object({ id: z.string(), center: z.tuple([z.number(), z.number()]), radius_m: z.number().optional() })),
  }),
});
export type LiteSimBriefing = z.output<typeof BriefingSchema>;

export interface LiteSimOptions {
  /** the battle's briefing (any seat's: the players, the map's sites, the rules and the catalogue) */
  briefing: unknown;
  cover: CoverMap;
  seed: number;
  /** the built-in AI's extra income, in percent (Armata's `ai_income_bonus_percent`) */
  aiBonusPercent?: number;
  /** a duel's map: every player seated, no built-in AI */
  duel?: boolean;
}

const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by);
/** how high each layer flies (Armata's `air`: helicopters at 30 m, jets at 250 m) */
const ALTITUDE = { ground: 0, lowAir: 30, highAir: 250 } as const;

/** Whether the segment a→b passes through a circle. */
function crosses(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, r: number): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const length2 = dx * dx + dy * dy;
  const t = length2 ? Math.max(0, Math.min(1, ((cx - ax) * dx + (cy - ay) * dy) / length2)) : 0;
  return dist(ax + t * dx, ay + t * dy, cx, cy) <= r;
}

export class LiteSimGame implements ArmataGame {
  readonly tickHz: number;
  tick = 0;
  phase: "preparation" | "active" | "finished" = "preparation";
  result: string | null = null;
  readonly scores: Record<string, number> = {};
  /** seconds of battle (preparation included) */
  timeS = 0;

  private readonly briefing: LiteSimBriefing;
  private readonly kinds: Map<string, SimKind>;
  private readonly cover: CoverMap;
  private readonly random: () => number;
  private readonly players: Player[];
  private readonly sides: [string, string];
  private readonly entries = new Map<string, [number, number]>();
  readonly objectives: Objective[];
  readonly units: Unit[] = [];
  private readonly pending: Pending[] = [];
  private readonly smokes: { x: number; y: number; untilS: number }[] = [];
  private readonly events: Record<string, unknown>[] = [];
  private readonly ai: EastAi[] = [];
  private nextId = 1;
  private nextPurchase = 1;
  private dispatchS = 0;
  private fightingS = 0;
  private carry = 0;
  /** per side: the enemies it sees now, and the contacts it hears */
  private readonly seen = new Map<string, Set<number>>();

  constructor(options: LiteSimOptions) {
    this.briefing = BriefingSchema.parse(options.briefing);
    this.kinds = kindsOf(armoryOf(options.briefing));
    this.cover = options.cover;
    this.random = seededRandom(options.seed);
    this.tickHz = this.briefing.rules.tick_hz;
    const rules = this.briefing.match_rules;
    this.players = this.briefing.players.map((player, index) => {
      const ai = !options.duel && player.controller !== undefined && player.controller !== "human";
      return {
        index,
        id: player.id,
        side: player.side,
        faction: player.faction ?? null,
        ai,
        ready: ai,
        credits: rules.credits_per_minute * rules.starting_minutes,
        bonus: ai ? (options.aiBonusPercent ?? 0) / 100 : 0,
      };
    });
    const sides = [...new Set(this.players.map((player) => player.side))];
    this.sides = [sides[0] ?? "blue", sides[1] ?? "red"];
    for (const side of this.sides) this.scores[side] = 0;
    for (const entry of this.briefing.sites.entries) if (!this.entries.has(entry.side)) this.entries.set(entry.side, entry.center);
    this.objectives = this.briefing.sites.objectives.map((objective) => ({
      id: objective.id,
      center: objective.center,
      radius: objective.radius_m ?? 50,
      owner: null,
      capturing: null,
      progress: 0,
      contested: false,
    }));
    for (const player of this.players) if (player.ai) this.ai.push(new EastAi(this, player.index, seededRandom(options.seed ^ 0x5eed)));
  }

  // ---------------------------------------------------------------- reading the battle (the AI's too)

  get mapSize(): [number, number] {
    return this.briefing.map.size;
  }
  kind(key: string): SimKind | undefined {
    return this.kinds.get(key);
  }
  catalogue(): SimKind[] {
    return [...this.kinds.values()];
  }
  player(index: number): Player | undefined {
    return this.players[index];
  }
  entryOf(side: string): [number, number] {
    return this.entries.get(side) ?? [this.mapSize[0] / 2, side === this.sides[0] ? this.mapSize[1] : 0];
  }
  enemyOf(side: string): string {
    return side === this.sides[0] ? this.sides[1] : this.sides[0];
  }
  sees(side: string): ReadonlySet<number> {
    return this.seen.get(side) ?? new Set();
  }
  unitById(id: number): Unit | undefined {
    return this.units.find((unit) => unit.id === id);
  }
  /** units on the field and on the way, for the cap */
  private countOf(owner: number): number {
    return this.units.filter((unit) => unit.owner === owner).length + this.pending.filter((each) => each.owner === owner).reduce((sum, each) => sum + (each.carrier ? 2 : 1), 0);
  }

  // ---------------------------------------------------------------- orders

  async step(orders: { player: string; order: WireOrder; side?: string }[], ticks: number): Promise<SimTickResult> {
    const acks = orders.map(({ player, order }) => ({ player, ack: this.apply(player, order) }));
    this.run(ticks);
    return { tick: this.tick, digest: "lite", finished: this.phase === "finished", acks, observation: undefined };
  }

  /** Runs `ticks` of the battle without orders (the AI's still come). */
  run(ticks: number): void {
    this.carry += ticks / this.tickHz;
    while (this.carry >= DT - 1e-9 && this.phase !== "finished") {
      this.carry -= DT;
      this.advance(DT);
    }
    this.tick += ticks;
  }

  private apply(playerId: string, order: WireOrder): { error: { reason: string } | null; refused: { unit: number; reason: { reason: string } }[] } {
    const player = this.players.find((each) => each.id === playerId);
    if (!player) return { error: { reason: "not_seated" }, refused: [] };
    return this.order(player, order);
  }

  /** One order of a player's (the AI's go through here too). */
  order(player: Player, order: WireOrder): { error: { reason: string } | null; refused: { unit: number; reason: { reason: string } }[] } {
    const refused: { unit: number; reason: { reason: string } }[] = [];
    const ok = { error: null, refused };
    if (this.phase === "finished") return { error: { reason: "finished" }, refused };
    const ids = (order.units as number[] | undefined) ?? [];
    const units: Unit[] = [];
    for (const id of ids) {
      const unit = this.unitById(id);
      if (!unit || unit.owner !== player.index) refused.push({ unit: id, reason: { reason: unit ? "not_owned" : "unknown_unit" } });
      else units.push(unit);
    }
    const point = (value: unknown): [number, number] | null =>
      Array.isArray(value) && Number.isFinite(value[0]) && Number.isFinite(value[1]) ? [Math.max(0, Math.min(this.mapSize[0], Number(value[0]))), Math.max(0, Math.min(this.mapSize[1], Number(value[1])))] : null;
    switch (order.kind) {
      case "ready":
        player.ready = true;
        return ok;
      case "confirm_purchase": {
        const kind = this.kinds.get(String(order.variant));
        const carrierKey = (order.carrier as string | null | undefined) ?? null;
        const carrier = carrierKey ? this.kinds.get(carrierKey) : null;
        if (!kind || (carrierKey && !carrier)) return { error: { reason: "unknown_unit" }, refused };
        const faction = player.faction;
        const offered = (each: SimKind) => faction === null || each.factions.includes(faction);
        if (!offered(kind) || (carrier && !offered(carrier))) return { error: { reason: "not_offered" }, refused };
        // as Armata: no squad on foot; a carrier takes what fits
        if (kind.soldiers > 0 && !carrier) return { error: { reason: "not_offered" }, refused };
        if (carrier && carrier.seats < kind.soldiers) return { error: { reason: "capacity_full" }, refused };
        const cost = kind.cost + (carrier?.cost ?? 0);
        if (cost > player.credits) return { error: { reason: "insufficient_credits" }, refused };
        if (this.countOf(player.index) + (carrier ? 2 : 1) > this.briefing.match_rules.max_units) return { error: { reason: "unit_cap" }, refused };
        player.credits -= cost;
        this.pending.push({ id: this.nextPurchase++, side: player.side, owner: player.index, kind: kind.key, carrier: carrierKey, destination: point(order.destination), arriveS: null });
        return ok;
      }
      case "cancel_pending": {
        const index = this.pending.findIndex((each) => each.id === order.purchase && each.owner === player.index && each.arriveS === null);
        if (index < 0) return { error: { reason: "unknown_purchase" }, refused };
        const [each] = this.pending.splice(index, 1);
        player.credits += (this.kinds.get(each!.kind)?.cost ?? 0) + (each!.carrier ? (this.kinds.get(each!.carrier)?.cost ?? 0) : 0);
        return ok;
      }
      case "move":
      case "attack_move":
      case "patrol": {
        const goal = point(order.goal);
        if (!goal) return { error: { reason: "invalid" }, refused };
        for (const unit of units) {
          if (unit.withdrawing) continue;
          if (unit.hold?.host.kind === "building") unit.hold = null;
          if (unit.hold) {
            refused.push({ unit: unit.id, reason: { reason: "aboard" } });
            continue;
          }
          unit.goal = goal;
          unit.attackMove = order.kind !== "move";
          unit.focus = null;
          unit.boarding = null;
          unit.entering = null;
        }
        return ok;
      }
      case "attack": {
        const target = order.target as { kind: string; id?: number } | undefined;
        const enemy = target?.kind === "identified" && target.id !== undefined ? this.unitById(target.id) : undefined;
        if (!enemy || !this.sees(player.side).has(enemy.id)) return { error: { reason: "not_identified" }, refused };
        for (const unit of units) {
          unit.focus = enemy.id;
          unit.goal = [enemy.x, enemy.y];
          unit.attackMove = true;
        }
        return ok;
      }
      case "stop":
        for (const unit of units) {
          if (unit.kind.jet) continue;
          unit.goal = null;
          unit.focus = null;
          unit.boarding = null;
          unit.entering = null;
        }
        return ok;
      case "set_engagement":
        for (const unit of units) unit.engagement = order.policy === "return_fire_only" ? "return_fire_only" : "fire_at_will";
        return ok;
      case "set_deployment":
        for (const unit of units) {
          if (!unit.kind.deploys && !unit.kind.supply) {
            refused.push({ unit: unit.id, reason: { reason: "cannot_deploy" } });
            continue;
          }
          if (order.deployed) {
            unit.goal = null;
            if (!unit.deployed && unit.deployLeftS <= 0) unit.deployLeftS = DEPLOY_S;
          } else {
            unit.deployed = false;
            unit.deployLeftS = 0;
          }
        }
        return ok;
      case "occupy_building": {
        const building = Number(order.building);
        const at = this.cover.buildings[building];
        if (!at) return { error: { reason: "unknown_building" }, refused };
        for (const unit of units) {
          if (unit.kind.soldiers === 0 || unit.hold) {
            refused.push({ unit: unit.id, reason: { reason: "cannot_occupy" } });
            continue;
          }
          unit.entering = { id: building, point: [at[0], at[1]] };
          unit.goal = [at[0], at[1]];
          unit.attackMove = false;
        }
        return ok;
      }
      case "exit_building":
        for (const unit of units) if (unit.hold?.host.kind === "building") unit.hold = null;
        return ok;
      case "board": {
        const carrier = this.unitById(Number(order.carrier));
        if (!carrier || carrier.side !== player.side || carrier.kind.seats <= 0) return { error: { reason: "no_carrier" }, refused };
        for (const unit of units) {
          if (unit.kind.soldiers === 0 || this.aboard(carrier) + unit.soldiers.filter((hp) => hp > 0).length > carrier.kind.seats) {
            refused.push({ unit: unit.id, reason: { reason: "capacity_full" } });
            continue;
          }
          if (unit.hold?.host.kind === "building") unit.hold = null;
          unit.boarding = carrier.id;
          unit.goal = [carrier.x, carrier.y];
          unit.attackMove = false;
        }
        return ok;
      }
      case "unload": {
        const goal = point(order.goal);
        for (const host of units) {
          for (const unit of this.units) {
            if (unit.hold?.host.id !== host.id || unit.hold.host.kind === "building") continue;
            unit.hold = null;
            unit.x = host.x + (this.random() - 0.5) * 10;
            unit.y = host.y + (this.random() - 0.5) * 10;
            unit.goal = goal;
            unit.attackMove = true;
          }
        }
        return ok;
      }
      case "pop_smoke":
        for (const unit of units) {
          if (unit.smoke <= 0) {
            refused.push({ unit: unit.id, reason: { reason: "no_smoke" } });
            continue;
          }
          unit.smoke -= 1;
          this.smokes.push({ x: unit.x, y: unit.y, untilS: this.timeS + SMOKE_S });
        }
        return ok;
      case "refund":
        for (const unit of units) {
          if (unit.kind.jet) {
            refused.push({ unit: unit.id, reason: { reason: "not_refundable" } });
            continue;
          }
          // a carrier's squad goes home with it
          for (const each of [unit, ...this.units.filter((other) => other.hold?.host.id === unit.id && other.hold.host.kind !== "building")]) {
            player.credits += each.kind.cost * REFUND;
            this.refunded(each, each.kind.cost * REFUND);
          }
        }
        return ok;
      case "note":
        return ok;
      default:
        return { error: { reason: "invalid" }, refused };
    }
  }

  private aboard(carrier: Unit): number {
    return this.units.filter((unit) => unit.hold?.host.id === carrier.id && unit.hold.host.kind !== "building").reduce((sum, unit) => sum + unit.soldiers.filter((hp) => hp > 0).length, 0);
  }

  private remove(unit: Unit): void {
    const index = this.units.indexOf(unit);
    if (index >= 0) this.units.splice(index, 1);
  }

  /** A unit put on the field as it is (a test's, or a scenario's): `owner` the player's index. */
  place(owner: number, key: string, at: [number, number]): Unit {
    const player = this.players[owner];
    if (!player || !this.kinds.has(key)) throw new Error(`No player ${owner} or no unit ${key}`);
    return this.spawn({ id: 0, side: player.side, owner, kind: key, carrier: null, destination: null, arriveS: null }, key, at);
  }

  // ---------------------------------------------------------------- the battle runs

  private spawn(each: Pending, key: string, at: [number, number]): Unit {
    const kind = this.kinds.get(key)!;
    const unit: Unit = {
      id: this.nextId++,
      side: each.side,
      owner: each.owner,
      kind,
      x: Math.max(0, Math.min(this.mapSize[0], at[0])),
      y: Math.max(0, Math.min(this.mapSize[1], at[1])),
      heading: 0,
      hp: kind.soldiers ? 0 : kind.hp,
      soldiers: new Array<number>(kind.soldiers).fill(kind.soldierHp),
      goal: null,
      attackMove: true,
      focus: null,
      moving: false,
      engagement: "fire_at_will",
      deployed: false,
      deployLeftS: 0,
      hold: null,
      boarding: null,
      entering: null,
      smoke: kind.layer === "ground" && kind.soldiers === 0 ? SMOKE_CHARGES : 0,
      ammo: kind.weapons.map((weapon) => weapon.ammo),
      cooldown: kind.weapons.map(() => this.random() * 2),
      target: null,
      firedS: Number.NEGATIVE_INFINITY,
      hitS: Number.NEGATIVE_INFINITY,
      attackers: new Map(),
      fuelS: kind.jet ? JET_FUEL_S : null,
      withdrawing: false,
      orbit: this.random() * Math.PI * 2,
    };
    // facing the enemy's entry
    const enemy = this.entryOf(this.enemyOf(each.side));
    unit.heading = Math.atan2(enemy[1] - unit.y, enemy[0] - unit.x);
    this.units.push(unit);
    return unit;
  }

  private dispatch(dt: number): void {
    this.dispatchS -= dt;
    const interval = this.briefing.match_rules.dispatch_interval_s;
    // one purchase on its way per side each interval; it arrives a few seconds later
    if (this.dispatchS <= 0) {
      for (const side of this.sides) {
        const next = this.pending.find((each) => each.side === side && each.arriveS === null);
        if (next) next.arriveS = this.timeS + (this.kinds.get(next.kind)?.jet ? JET_ARRIVE_S : ARRIVE_S);
      }
      this.dispatchS = interval;
    }
    for (const each of [...this.pending]) {
      if (each.arriveS === null || each.arriveS > this.timeS) continue;
      this.pending.splice(this.pending.indexOf(each), 1);
      const entry = this.entryOf(each.side);
      const at: [number, number] = [entry[0] + (this.random() - 0.5) * 120, entry[1] + (this.random() - 0.5) * 40];
      const unit = this.spawn(each, each.carrier ?? each.kind, at);
      if (each.destination) unit.goal = [...each.destination];
      if (each.carrier) {
        const squad = this.spawn(each, each.kind, at);
        squad.hold = { host: { id: unit.id, kind: each.carrier }, phase: "inside" };
      }
      if (unit.kind.jet && !unit.goal) unit.goal = [this.mapSize[0] / 2, this.mapSize[1] / 2];
    }
  }

  private advance(dt: number): void {
    this.timeS += dt;
    if (this.phase === "preparation") {
      const seated = this.players.filter((player) => !player.ai);
      if (this.timeS >= this.briefing.match_rules.preparation_s || (seated.length > 0 && seated.every((player) => player.ready))) this.phase = "active";
      else {
        for (const ai of this.ai) ai.think(this.timeS, this.phase);
        return;
      }
    }
    this.fightingS += dt;
    for (const ai of this.ai) ai.think(this.timeS, this.phase);
    const rules = this.briefing.match_rules;
    for (const player of this.players) player.credits += (rules.credits_per_minute / 60) * dt * (1 + player.bonus);
    this.dispatch(dt);
    for (let index = this.smokes.length - 1; index >= 0; index -= 1) if (this.smokes[index]!.untilS <= this.timeS) this.smokes.splice(index, 1);
    this.move(dt);
    this.look();
    this.fire(dt);
    this.serve(dt);
    this.zones(dt);
  }

  private move(dt: number): void {
    const [W, H] = this.mapSize;
    for (const unit of this.units) {
      if (unit.hold) {
        const host = unit.hold.host.kind === "building" ? null : this.unitById(unit.hold.host.id);
        if (host) {
          unit.x = host.x;
          unit.y = host.y;
        }
        unit.moving = false;
        continue;
      }
      if (unit.deployLeftS > 0) {
        unit.deployLeftS -= dt;
        if (unit.deployLeftS <= 0) unit.deployed = true;
      }
      if (unit.kind.jet) {
        this.fly(unit, dt);
        continue;
      }
      if (unit.boarding !== null) {
        const carrier = this.unitById(unit.boarding);
        if (!carrier) unit.boarding = null;
        else if (dist(unit.x, unit.y, carrier.x, carrier.y) <= BOARD_M) {
          unit.hold = { host: { id: carrier.id, kind: carrier.kind.key }, phase: "inside" };
          unit.boarding = null;
          unit.goal = null;
          continue;
        } else unit.goal = [carrier.x, carrier.y];
      }
      if (unit.entering && dist(unit.x, unit.y, unit.entering.point[0], unit.entering.point[1]) <= ENTER_M) {
        unit.hold = { host: { id: unit.entering.id, kind: "building" }, phase: "inside" };
        unit.entering = null;
        unit.goal = null;
        continue;
      }
      const goal = unit.focus !== null ? this.focusGoal(unit) : unit.goal;
      // attack-move: stops where an enemy it sees is within its reach
      const halted = unit.attackMove && goal !== null && this.enemyInReach(unit);
      if (!goal || halted) {
        unit.moving = false;
        continue;
      }
      const dx = goal[0] - unit.x;
      const dy = goal[1] - unit.y;
      const d = Math.hypot(dx, dy);
      const suppressed = this.timeS - unit.hitS < SUPPRESSED_S && unit.kind.layer === "ground";
      const step = unit.kind.speed * dt * (suppressed ? 0.65 : 1);
      if (d <= step) {
        unit.x = goal[0];
        unit.y = goal[1];
        if (unit.focus === null) unit.goal = null;
        unit.moving = d > 0.5;
      } else {
        unit.x += (dx / d) * step;
        unit.y += (dy / d) * step;
        unit.heading = Math.atan2(dy, dx);
        unit.moving = true;
      }
      if (unit.moving) {
        unit.deployed = false;
        unit.deployLeftS = 0;
      }
      unit.x = Math.max(0, Math.min(W, unit.x));
      unit.y = Math.max(0, Math.min(H, unit.y));
    }
  }

  private focusGoal(unit: Unit): [number, number] | null {
    const enemy = unit.focus === null ? undefined : this.unitById(unit.focus);
    if (!enemy || !this.sees(unit.side).has(enemy.id)) {
      unit.focus = null;
      return unit.goal;
    }
    return [enemy.x, enemy.y];
  }

  /** A jet circles its spot until its fuel runs low, then leaves by its side's edge. */
  private fly(unit: Unit, dt: number): void {
    unit.fuelS = (unit.fuelS ?? JET_FUEL_S) - dt;
    const entry = this.entryOf(unit.side);
    if (!unit.withdrawing && unit.fuelS <= 6) {
      unit.withdrawing = true;
      unit.goal = [entry[0], entry[1] > this.mapSize[1] / 2 ? this.mapSize[1] + 400 : -400];
    }
    const goal = unit.goal ?? [this.mapSize[0] / 2, this.mapSize[1] / 2];
    let aim: [number, number] = goal;
    if (!unit.withdrawing && dist(unit.x, unit.y, goal[0], goal[1]) <= JET_ORBIT_M * 1.2) {
      unit.orbit += (unit.kind.speed * dt) / JET_ORBIT_M;
      aim = [goal[0] + Math.cos(unit.orbit) * JET_ORBIT_M, goal[1] + Math.sin(unit.orbit) * JET_ORBIT_M];
    }
    const dx = aim[0] - unit.x;
    const dy = aim[1] - unit.y;
    const d = Math.hypot(dx, dy) || 1;
    const step = Math.min(d, unit.kind.speed * dt);
    unit.x += (dx / d) * step;
    unit.y += (dy / d) * step;
    unit.heading = Math.atan2(dy, dx);
    unit.moving = true;
    if (unit.withdrawing && (unit.y < -200 || unit.y > this.mapSize[1] + 200 || unit.fuelS < -20)) this.remove(unit);
  }

  private reachOf(unit: Unit, layer: SimKind["layer"]): number {
    let reach = 0;
    for (const weapon of unit.kind.weapons) {
      if (weapon.indirect) continue;
      const range = layer === "ground" ? (weapon.ground ? weapon.rangeM : 0) : weapon.airRangeM;
      if (range > reach) reach = range;
    }
    return reach;
  }

  private enemyInReach(unit: Unit): boolean {
    const seen = this.sees(unit.side);
    for (const enemy of this.units) {
      if (enemy.side === unit.side || !seen.has(enemy.id)) continue;
      if (this.reach(unit, enemy) <= this.reachOf(unit, enemy.kind.layer)) return true;
    }
    return false;
  }

  private inBuilding(unit: Unit): boolean {
    return unit.hold?.host.kind === "building";
  }

  private hidden(unit: Unit): boolean {
    return !!unit.hold && !this.inBuilding(unit);
  }

  private smoked(ax: number, ay: number, bx: number, by: number): boolean {
    for (const smoke of this.smokes) if (crosses(ax, ay, bx, by, smoke.x, smoke.y, SMOKE_M)) return true;
    return false;
  }

  /** How far `observer` sees `target` (metres). */
  private sightOf(observer: Unit, target: Unit): number {
    const base = observer.kind.sight[target.kind.layer];
    if (target.kind.layer !== "ground") return base;
    let factor = Math.min(1.1, 0.6 + 0.15 * target.kind.signature);
    if (this.inBuilding(target)) factor *= 0.2;
    else if (inTreeLine(this.cover, target.x, target.y)) factor *= 0.5;
    if (!target.moving) factor *= 0.85;
    if (this.timeS - target.firedS < 3) factor = Math.max(factor, 1);
    return base * factor;
  }

  private look(): void {
    for (const side of this.sides) {
      const seen = new Set<number>();
      const mine = this.units.filter((unit) => unit.side === side && !this.hidden(unit) && !unit.withdrawing);
      for (const enemy of this.units) {
        if (enemy.side === side || this.hidden(enemy)) continue;
        for (const unit of mine) {
          const d = dist(unit.x, unit.y, enemy.x, enemy.y);
          if (d <= CLOSE_M || (d <= this.sightOf(unit, enemy) && !this.smoked(unit.x, unit.y, enemy.x, enemy.y))) {
            seen.add(enemy.id);
            break;
          }
        }
      }
      this.seen.set(side, seen);
    }
  }

  /** The armour a round meets: the roof from above, else the face turned to the shooter. */
  private armourFacing(target: Unit, from: Unit, weapon: SimWeapon): number {
    const armour = target.kind.armour;
    // an aircraft is hit wherever it's thinnest (it turns, climbs, dives; Armata's rounds meet it from every side)
    if (target.kind.layer !== "ground") return Math.min(armour.front, armour.side, armour.rear, armour.roof);
    if (weapon.topAttack || weapon.indirect || from.kind.layer !== "ground") return armour.roof;
    const bearing = Math.atan2(from.y - target.y, from.x - target.x);
    let angle = Math.abs(bearing - target.heading) % (Math.PI * 2);
    if (angle > Math.PI) angle = Math.PI * 2 - angle;
    return angle < Math.PI / 3 ? armour.front : angle > (Math.PI * 2) / 3 ? armour.rear : armour.side;
  }

  /** The damage one round of `weapon` would do to `target` (0: it can't hurt it). */
  private damageOf(weapon: SimWeapon, target: Unit, from: Unit): number {
    if (target.kind.soldiers > 0) return weapon.damage * weapon.splash;
    const armour = this.armourFacing(target, from, weapon);
    if (weapon.penetration >= armour) return weapon.damage;
    if (weapon.penetration >= armour * 0.6) return weapon.damage * 0.25;
    return 0;
  }

  /** The slant range between two units (one may fly). */
  private reach(a: Unit, b: Unit): number {
    return Math.hypot(a.x - b.x, a.y - b.y, ALTITUDE[a.kind.layer] - ALTITUDE[b.kind.layer]);
  }

  private canHit(weapon: SimWeapon, unit: Unit, target: Unit, d: number): boolean {
    if (target.kind.layer === "ground") {
      if (!weapon.ground || d > weapon.rangeM || d < weapon.minRangeM) return false;
    } else if (d > weapon.airRangeM) return false;
    if (weapon.stationary && (unit.moving || (unit.kind.deploys && !unit.deployed))) return false;
    if (unit.kind.jet && unit.withdrawing) return false;
    return true;
  }

  private fire(dt: number): void {
    const alive = new Set(this.units.map((unit) => unit.id));
    for (const unit of [...this.units]) {
      if (!alive.has(unit.id) || this.hidden(unit)) continue;
      const seen = this.sees(unit.side);
      const suppressed = this.timeS - unit.hitS < SUPPRESSED_S;
      let aimed: number | null = null;
      unit.kind.weapons.forEach((weapon, w) => {
        unit.cooldown[w] = Math.max(0, (unit.cooldown[w] ?? 0) - dt * (suppressed ? 0.65 : 1));
        if (unit.cooldown[w]! > 0 || unit.ammo[w] === 0) return;
        const target = this.pick(unit, weapon, seen, alive);
        if (!target) return;
        aimed ??= target.id;
        const rounds = weapon.perSoldier ? unit.soldiers.filter((hp) => hp > 0).length : 1;
        if (rounds <= 0) return;
        unit.cooldown[w] = weapon.everyS * (0.85 + this.random() * 0.3);
        if (unit.ammo[w] !== null) unit.ammo[w] = Math.max(0, unit.ammo[w]! - 1);
        unit.firedS = this.timeS;
        const d = this.reach(unit, target);
        for (let round = 0; round < rounds && alive.has(target.id); round += 1) {
          if (this.random() >= this.hitChance(weapon, unit, target, d)) continue;
          this.hurt(target, unit, this.damageOf(weapon, target, unit) * (this.inBuilding(target) ? 0.3 : 1));
          if (this.strength(target) <= 0) {
            alive.delete(target.id);
            this.destroyed(target, unit);
          }
        }
      });
      unit.target = aimed;
    }
  }

  /** What a weapon fires at: its unit's focus, then what it aimed at, then the nearest it can hurt most. */
  private pick(unit: Unit, weapon: SimWeapon, seen: ReadonlySet<number>, alive: ReadonlySet<number>): Unit | null {
    const returning = unit.engagement === "return_fire_only";
    const fair = (enemy: Unit | undefined): enemy is Unit => {
      if (!enemy || enemy.side === unit.side || !alive.has(enemy.id) || !seen.has(enemy.id) || this.hidden(enemy)) return false;
      if (returning && (this.timeS - (unit.attackers.get(enemy.id) ?? Number.NEGATIVE_INFINITY) > 10)) return false;
      if (!this.canHit(weapon, unit, enemy, this.reach(unit, enemy))) return false;
      // direct fire needs a clear line (indirect: someone of its side sees it)
      return weapon.indirect || !this.smoked(unit.x, unit.y, enemy.x, enemy.y);
    };
    for (const id of [unit.focus, unit.target]) {
      const enemy = id === null ? undefined : this.unitById(id);
      if (fair(enemy) && this.damageOf(weapon, enemy, unit) > 0) return enemy;
    }
    let best: Unit | null = null;
    let bestScore = -Infinity;
    for (const enemy of this.units) {
      if (!fair(enemy)) continue;
      const damage = this.damageOf(weapon, enemy, unit);
      if (damage <= 0) continue;
      const d = dist(unit.x, unit.y, enemy.x, enemy.y);
      // a weapon goes for what it hurts most, nearer first; one firing at us first
      const score = damage / Math.max(1, this.maxStrength(enemy)) - d / 2000 + (unit.attackers.has(enemy.id) ? 0.2 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = enemy;
      }
    }
    return best;
  }

  private hitChance(weapon: SimWeapon, unit: Unit, target: Unit, d: number): number {
    let p = weapon.indirect ? HIT.indirect : weapon.guided ? HIT.guided : HIT.direct;
    const range = target.kind.layer === "ground" ? weapon.rangeM : weapon.airRangeM;
    if (!weapon.guided) p *= 1 - 0.6 * Math.min(1, d / Math.max(1, range));
    if (unit.moving && !weapon.guided) p *= 0.5;
    if (target.moving) p *= 0.85;
    if (target.kind.layer !== "ground" && !weapon.guided) p *= 0.6;
    if (target.kind.layer === "ground" && !this.inBuilding(target) && inTreeLine(this.cover, target.x, target.y)) p *= target.kind.soldiers ? 0.5 : 0.75;
    return p;
  }

  private maxStrength(unit: Unit): number {
    return unit.kind.soldiers ? unit.kind.soldiers * unit.kind.soldierHp : unit.kind.hp;
  }

  strength(unit: Unit): number {
    return unit.kind.soldiers ? unit.soldiers.reduce((sum, hp) => sum + Math.max(0, hp), 0) : unit.hp;
  }

  private hurt(target: Unit, from: Unit, damage: number): void {
    if (damage <= 0) return;
    target.hitS = this.timeS;
    target.attackers.set(from.id, this.timeS);
    if (!target.kind.soldiers) {
      target.hp -= damage;
      return;
    }
    // a squad: the round's damage on one soldier, its blast on the next ones
    const each = damage / Math.max(1, Math.round(damage / Math.max(1, target.kind.soldierHp)) || 1);
    let left = damage;
    for (let index = 0; index < target.soldiers.length && left > 0; index += 1) {
      if (target.soldiers[index]! <= 0) continue;
      const take = Math.min(target.soldiers[index]!, Math.min(left, each));
      target.soldiers[index]! -= take;
      left -= take;
    }
  }

  /** A unit gone home for `amount` (#769: the match report lists it, as Armata's does, with what it returned). */
  private refunded(unit: Unit, amount: number): void {
    this.remove(unit);
    this.events.push({ kind: "refund", tick: Math.round(this.timeS * this.tickHz), side: unit.side, unitId: unit.id, unitKind: unit.kind.key, owner: unit.owner, amount });
  }

  private destroyed(unit: Unit, killer: Unit | null): void {
    this.remove(unit);
    if (killer) {
      const factor = unit.kind.supply ? this.briefing.match_rules.supply_kill_factor : 1;
      const player = this.players[killer.owner];
      if (player) player.credits += unit.kind.cost * BOUNTY * factor;
    }
    this.events.push({
      kind: "kill",
      tick: Math.round(this.timeS * this.tickHz),
      side: unit.side,
      unitId: unit.id,
      unitKind: unit.kind.key,
      killer: killer ? { side: killer.side, unitId: killer.id, unitKind: killer.kind.key } : null,
    });
    // the squad aboard bails out (in the air, half of it is lost)
    for (const rider of this.units.filter((each) => each.hold?.host.id === unit.id && each.hold.host.kind !== "building")) {
      rider.hold = null;
      const air = unit.kind.layer !== "ground";
      rider.soldiers = rider.soldiers.map((hp, index) => (air && index % 2 === 0 ? 0 : hp * 0.75));
      if (this.strength(rider) <= 0) this.destroyed(rider, killer);
    }
  }

  /** Supply trucks standing still mend and rearm their side's ground units near them. */
  private serve(dt: number): void {
    for (const truck of this.units) {
      if (!truck.kind.supply || truck.moving || this.hidden(truck)) continue;
      for (const unit of this.units) {
        if (unit.side !== truck.side || unit === truck || unit.kind.layer === "highAir" || dist(unit.x, unit.y, truck.x, truck.y) > SERVICE_M) continue;
        if (unit.kind.soldiers) {
          // first aid, then a soldier replaced every 20 s
          unit.soldiers = unit.soldiers.map((hp) => (hp > 0 ? Math.min(unit.kind.soldierHp, hp + 3.5 * dt) : this.random() < dt / 20 ? unit.kind.soldierHp : 0));
        } else unit.hp = Math.min(unit.kind.hp, unit.hp + dt);
        unit.kind.weapons.forEach((weapon, w) => {
          if (weapon.ammo !== null && unit.ammo[w] !== null) unit.ammo[w] = Math.min(weapon.ammo, unit.ammo[w]! + Math.max(1, weapon.ammo * 0.02) * dt);
        });
      }
    }
  }

  private zones(dt: number): void {
    const rules = this.briefing.match_rules;
    const majority = Math.floor(this.objectives.length / 2) + 1;
    const rate = rules.victory_score / (rules.majority_s * majority);
    for (const objective of this.objectives) {
      const reach = objective.radius + rules.garrison_hold_m;
      const present = new Set<string>();
      for (const unit of this.units) {
        if (unit.kind.layer !== "ground" || this.hidden(unit)) continue;
        if (dist(unit.x, unit.y, objective.center[0], objective.center[1]) <= reach) present.add(unit.side);
      }
      objective.contested = present.size > 1;
      if (present.size === 1) {
        const [side] = present;
        if (objective.owner !== side) {
          if (objective.capturing !== side) {
            objective.capturing = side!;
            objective.progress = 0;
          }
          objective.progress += dt / rules.capture_s;
          if (objective.progress >= 1) {
            objective.owner = side!;
            objective.capturing = null;
            objective.progress = 0;
          }
        } else {
          objective.capturing = null;
          objective.progress = 0;
        }
      } else if (present.size === 0 && objective.capturing) {
        objective.progress = Math.max(0, objective.progress - dt / rules.capture_s);
        if (objective.progress === 0) objective.capturing = null;
      }
      if (objective.owner) this.scores[objective.owner] = (this.scores[objective.owner] ?? 0) + rate * dt;
    }
    // every zone held, and no enemy ground unit in one: the match is won at once; or the score reached
    for (const side of this.sides) {
      const enemy = this.enemyOf(side);
      const all = this.objectives.length > 0 && this.objectives.every((objective) => objective.owner === side && !objective.contested);
      const clear = this.objectives.every((objective) => !this.units.some((unit) => unit.side === enemy && unit.kind.layer === "ground" && !this.hidden(unit) && dist(unit.x, unit.y, objective.center[0], objective.center[1]) <= objective.radius + rules.garrison_hold_m));
      if ((all && clear) || (this.scores[side] ?? 0) >= rules.victory_score) {
        this.phase = "finished";
        this.result = side;
        return;
      }
    }
  }

  // ---------------------------------------------------------------- the views

  /** A side's view, in the shapes Armata's decoder gives (`toPlain`): what lite's seat and frames read. */
  view(side: string): unknown {
    const seen = this.sees(side);
    const own = this.units.filter((unit) => unit.side === side);
    const contacts = this.contactsOf(side, seen);
    const players = this.players.filter((player) => player.side === side);
    return {
      tick: this.tick,
      own: own.map((unit) => ({
        id: unit.id,
        owner: unit.owner,
        kind: unit.kind.key,
        position: [unit.x, unit.y, ALTITUDE[unit.kind.layer]],
        hp: unit.kind.soldiers ? this.strength(unit) : unit.hp,
        memberHp: unit.soldiers.map((hp) => Math.max(0, (100 * hp) / Math.max(1, unit.kind.soldierHp))),
        state: unit.moving ? "moving" : "idle",
        engagement: unit.engagement,
        suppression: this.timeS - unit.hitS < SUPPRESSED_S ? "suppressed" : "none",
        goal: unit.goal,
        smoke: unit.smoke,
        withdrawing: unit.withdrawing,
        hold: unit.hold,
        steps: unit.goal ? [{ kind: unit.attackMove ? "attack_move" : "move", point: unit.goal, attackMove: unit.attackMove }] : [],
        mounts: unit.kind.weapons.map((weapon, w) => ({ ammo: [unit.ammo[w] ?? null], target: unit.target === null ? null : { kind: "identified", id: unit.target } })),
      })),
      identified: this.units
        .filter((enemy) => enemy.side !== side && seen.has(enemy.id))
        .map((enemy) => ({ id: enemy.id, kind: enemy.kind.key, cost: enemy.kind.cost, position: [enemy.x, enemy.y, ALTITUDE[enemy.kind.layer]], smoking: false, building: this.inBuilding(enemy) ? enemy.hold!.host.id : null })),
      contacts,
      skirmish: {
        phase: this.phase,
        preparationRemainingS: this.phase === "preparation" ? Math.max(0, this.briefing.match_rules.preparation_s - this.timeS) : 0,
        players: players.map((player) => ({
          index: player.index,
          id: player.id,
          controller: player.ai ? "active_ai" : "human",
          ready: player.ready,
          credits: Math.floor(player.credits + 1e-6),
          incomePerMinute: this.briefing.match_rules.credits_per_minute * (1 + player.bonus),
          unitCount: this.units.filter((unit) => unit.owner === player.index).length,
          cap: this.briefing.match_rules.max_units,
          pending: this.pending.filter((each) => each.owner === player.index).map((each) => ({ id: each.id, kind: each.kind, destination: each.destination ?? undefined, carrier: each.carrier })),
          offered: null,
        })),
        scores: [this.scores[this.sides[0]] ?? 0, this.scores[this.sides[1]] ?? 0],
        result: this.result,
        objectives: this.objectives.map((objective) => ({
          id: objective.id,
          center: objective.center,
          radiusM: objective.radius,
          owner: objective.owner,
          capturing: objective.capturing,
          captureProgress: objective.progress,
          contested: objective.contested,
        })),
        // as Armata: the match report only once it ended by itself
        report: this.phase === "finished" ? { events: this.events } : null,
      },
      notes: [],
    };
  }

  /** Enemies not seen that fired lately within earshot of one of ours: a contact around where they are. */
  private contactsOf(side: string, seen: ReadonlySet<number>): { id: number; source: string; center: [number, number, number]; radius: number; kind: null; evidenceTick: number }[] {
    const mine = this.units.filter((unit) => unit.side === side);
    const out: { id: number; source: string; center: [number, number, number]; radius: number; kind: null; evidenceTick: number }[] = [];
    for (const enemy of this.units) {
      if (enemy.side === side || seen.has(enemy.id) || this.timeS - enemy.firedS > CONTACT_S) continue;
      if (!mine.some((unit) => dist(unit.x, unit.y, enemy.x, enemy.y) <= HEARD_M)) continue;
      // a contact is the area a shot was heard in: rounded to 100 m
      out.push({ id: 100_000 + enemy.id, source: "sound", center: [Math.round(enemy.x / 100) * 100, Math.round(enemy.y / 100) * 100, 0], radius: 100, kind: null, evidenceTick: Math.round(enemy.firedS * this.tickHz) });
    }
    return out;
  }

  /** nothing to free (the engine's game has wasm memory; this one is plain objects) */
  free(): void {}
}

/**
 * What Lite Sim plays from, out of a map's scenario (the JSON the engine resumes, which the tab has whole): its players,
 * size, sites, the match's rules (`skirmish.rules`, with the AI's income bonus) and the whole catalogue with its weapons.
 * Not the tab's briefing: the server trims that to what bots read (no armour, speeds, squads' soldiers…).
 */
export function liteBriefingOf(scenario: unknown): unknown {
  const s = (scenario ?? {}) as {
    players?: unknown;
    map?: { size?: unknown };
    rules?: { tick_hz?: unknown; catalog?: unknown; weapons?: unknown };
    skirmish?: { rules?: unknown; sites?: unknown };
  };
  return {
    players: s.players,
    map: { size: s.map?.size },
    rules: { tick_hz: s.rules?.tick_hz, catalog: s.rules?.catalog, weapons: s.rules?.weapons },
    match_rules: s.skirmish?.rules,
    sites: s.skirmish?.sites,
  };
}

/** The built-in AI's extra income as the battle's briefing has it (Armata's `ai_income_bonus_percent`; none: 0). */
export function liteBonusOf(briefing: unknown): number {
  const rules = (briefing as { match_rules?: { ai_income_bonus_percent?: unknown } } | null)?.match_rules;
  return typeof rules?.ai_income_bonus_percent === "number" ? rules.ai_income_bonus_percent : 0;
}

export type LiteSimUnit = Unit;
export type LiteSimPlayer = Player;
