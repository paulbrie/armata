import { ARMIES } from "@/schemas/entities/tnn";
import type { CommanderOrder, Point } from "@/schemas/armata/orders";
import type { OwnUnit, PlainView } from "@/schemas/armata/view";
import { buildSituation, type BattleContext, type Situation } from "@/lib/armata/situation";
import { roundsOf, type BattleFrame, type BattleKill } from "@/lib/armata/sim/frames";
import { addReady, startPreparation } from "@/lib/armata/sim/episode";
import { spotOf } from "@/lib/armata/tnn/policy";
import { PilotLinks, allowedRequests, LINK_OUTPUTS, type LinkMode } from "./links";
import { forward } from "../brain";
import type { RewardWeights } from "../sim";
import {
  ARMATA_COMMANDER_NET,
  COMMAND_EVERY_S,
  DEFAULT_KIND_ORDER,
  frontZones,
  kindOrdersOf,
  splitZones,
  purchaseOf,
  ARMOUR_NEAR_M,
  ARMOUR_SEEN_S,
  RESELL_OUT,
  SEEN_FORGET_S,
  SPEND_ANYWAY,
  SPEND_OUT,
  ZONE_NEAR_M,
  ZONES,
  type KindOrder,
} from "./commander-net";
import { explainDecision, type CommanderNote } from "./explain";
import { weightsByKind } from "./kind-rewards";
import { emptyTally, fliesInfo, reachAgainst, standoffOf, STANDOFF_KINDS, type KindTally } from "./standoff";
import { aimTarget } from "./artillery";
import { inTreeLine, nearestBuilding, nearestTreeLine, NO_COVER, type CoverMap } from "./cover";
import { airMissilesInFlight, missilesNear, type UnitExpert } from "./experts";
import { backFrom, distanceM, place, sideFrame, strengthOf, turn, type SideFrame } from "./frame";
import { AIRBORNE, ARMATA_KINDS as KINDS, kindOfKey, networkArmy, squadCarrierOf, threatOf, THREATS, variantsOf, type ArmataKind as UnitKind, type Threat } from "./kinds";
import {
  ARMATA_UNIT_NET,
  clampKm,
  CLOSE_FRIEND_M,
  COVER_M,
  COVER_OUT,
  FAR_KM,
  HURT_BELOW,
  intentOf,
  NEAR_ENEMY_M,
  REPAIR_OUT,
  AIM_OUT,
  RIDE_OUT,
  SEAT_M,
  SERVICE_M,
  SHORT_BELOW,
  SMOKE_OUT,
  type UnitIntent,
  UNIT_FEATURES,
  UNIT_OUTPUTS,
} from "./unit-net";

/**
 * #733, one side of an Armata battle played by lite's networks: its commander's (zones, stances, purchases) and one
 * per kind for its units. Each look at the battle (`SeatLook`, every second of it) adds up the networks' rewards
 * since the last; each decision turns what the networks say into Armata's orders, only those that change, within
 * the game's orders a second. Pure: the game is the caller's (`match.ts`).
 */

/** The battle as a side sees it at one tick: its own view, and the other side's when the game gives it. */
export interface SeatLook {
  tick: number;
  /** seconds since tick 0 (preparation included) */
  timeS: number;
  view: PlainView;
  /** the other side's own view (its units' strength: what this side's fire did); null: not known */
  enemy: PlainView | null;
  /** both sides' units and what each one's weapons aim at (`frameOf`) */
  frame: BattleFrame;
  /** units destroyed since the last look (the match report) */
  kills: BattleKill[];
  /** the other side's units it resold (a duel's other seat): gone from its view, not destroyed */
  enemyResold?: ReadonlySet<number>;
  /** #945: Armata's view of this side as it came (what the parsed `view` leaves out: the projectiles in flight) */
  raw?: unknown;
}

/** What a seat plays with: the networks by slot (the kinds' in `KINDS` order, then the commander's). */
export interface SeatOptions {
  context: BattleContext;
  hidden: number;
  brains: Float32Array[];
  rewards: RewardWeights;
  /** seconds of fighting after the preparation */
  duration: number;
  /** the map's houses and tree lines (#733: units are paid for the cover they take); none: no cover */
  cover?: CoverMap;
  /** #733: the commander's decisions told in words (`explain.ts`), for the battle shown (training doesn't need them) */
  explain?: boolean;
  /**
   * #733: a kind's units split across the zones by the commander's zone scores (`splitZones`), not all to its
   * highest-scored zone
   */
  splitZones?: boolean;
  links?: LinkMode;
  filterRequests?: boolean;
  /**
   * #772: a policy written by hand plays this side in place of the networks (`brains` unused): the commander's and
   * each kind's outputs from the same inputs, so everything else (orders, purchases, notes) is the seat's as ever
   */
  script?: SeatScript;
  /**
   * #945, mixed experts: these kinds' units played by a script's rules (its `unit`: deterministic, the doctrine's own),
   * the other kinds and the commander by the networks. The script's unit rule reads only the unit's own inputs, so it
   * follows the commander network's zones and stances as it follows its own commander's
   */
  scriptedUnits?: { script: SeatScript; kinds: readonly UnitKind[] };
  /**
   * #945, deterministic experts by kind (`experts.ts`: the Apache's rule): its units decided by the expert, before any
   * script or network; it reads what a network would and the enemy missiles near the unit
   */
  experts?: readonly UnitExpert[];
  /**
   * #930, a drill: the least of a kind the commander keeps, on the field and on the way (those lost bought again). A
   * kind short of it is bought before the commander's own choice, saved for while it can't pay
   */
  drill?: Partial<Record<UnitKind, number>>;
}

/** #772, a side played by rules: what a network would say, from what it would see. Deterministic. */
export interface SeatScript {
  readonly name: string;
  /** the commander's outputs (`COMMANDER_OUTPUT_NAMES`) from its inputs (`COMMANDER_FEATURES`) */
  commander(input: Float32Array, out: Float32Array): void;
  /** a unit's outputs (`UNIT_OUTPUTS`) from its inputs (`UNIT_FEATURES`), by its kind */
  unit(kind: UnitKind, input: Float32Array, out: Float32Array): void;
}

/** slot of a kind's network; the commander's is the last */
export const COMMANDER_SLOT = KINDS.length;
/** a unit idle this far from where it was sent is sent again (metres) */
const ARRIVED_M = 40;
/** and at most this often (seconds) */
const RESEND_S = 10;
/** a unit's smoke, at most this often (seconds) */
const SMOKE_EVERY_S = 15;
/** stance below this: the units hold their fire until fired on */
const HOLD_FIRE_BELOW = -0.3;
/** stance above this: the units go by attack-move */
const ATTACK_MOVE_ABOVE = 0.3;
/** an enemy this near a unit (or within its weapons' reach, if farther) is a threat to it: cover pays then (metres) */
const THREAT_M = 800;
/** a zone of ours with no enemy or contact this near its centre (and nobody taking it) is quiet (metres) */
const QUIET_M = 600;
/** a unit this far beyond a zone's radius counts as in it, for "taking" (metres) */
const TAKE_SLACK_M = 30;
/** a quiet zone's garrison: the ground units nearest its centre, these many; the others there loiter */
const GARRISON = 2;
/** a unit this near a friend in contact supports it (metres) */
const SUPPORT_M = 300;
/** a friend's reach when its weapons' isn't known (metres) */
const DEFAULT_REACH_M = 600;
/** damage to an enemy that's firing at one of ours counts this many times */
const DEFENDING = 2;
/** a carrier lets its squad off this near its spot in its zone (metres) */
const UNLOAD_AT_M = 150;
/** or with an enemy its side has identified this near (metres) */
const UNLOAD_ENEMY_M = 400;
/** the kinds that fight for a zone, and those that support them (the commander sees each near every zone) */
const FIGHTING: ReadonlySet<UnitKind> = new Set(["tank", "infantry", "transport"]);
const SUPPORT: ReadonlySet<UnitKind> = new Set(["airDefense", "supply", "artillery"]);

/** a unit missing from its side's view this many looks in a row is gone (destroyed, unless resold) */
const GONE_LOOKS = 2;
/** the commander's pay for a unit destroyed or lost is per this many credits of its price */
const PRICE_UNIT = 200;
/** moves are kept this far inside the map's edge (metres) */
const EDGE_M = 30;
/** a helicopter's spot: this far back from its zone, towards its side's entry (metres), spread within this */
const OVERWATCH_M = 400;
const OVERWATCH_SPREAD_M = 80;
/** a unit is resold only once it's been on the field this long (seconds of battle) */
const RESELL_AFTER_S = 90;
/** air defence is idle once nothing flying has been identified this long (seconds of battle) */
const AIR_IDLE_S = 120;
/** the commander resells at most one unit this often (seconds of battle) */
const RESELL_EVERY_S = 30;
/** a counter purchase not on the field this long after it was ordered is forgotten (refused, or lost on the way) */
const COUNTER_WAIT_S = 90;
/** a hurt unit goes to a supply truck this far at most (metres) */
const REPAIR_M = 1500;
/** a unit engages an enemy this near its spot in its zone (or within its weapons' reach), not farther (metres) */
const LEASH_M = 500;
/** an aircraft's leash: it circles ~500 m around where it's sent at 650 km/h (metres) */
const AIR_LEASH_M = 1500;
/** how far "back" takes a unit (metres) */
const BACK_M = 200;

interface UnitMemory {
  kind: UnitKind;
  /** the threat it was bought to answer (the commander's counter), or null */
  counters: Threat | null;
  /** its strength and ammunition at the last look (a supply truck's work shows as their rise) */
  seenStrength: number;
  seenAmmo: number;
  /** the last order sent it and when */
  key: string | null;
  sentS: number;
  smokeS: number;
  deployed: boolean;
  strength: number;
  goal: Point | null;
  goalM: number | null;
  /** #930: its rounds left at the last look (all its limited ammunition); null: not known, or its weapons never run out */
  rounds: number | null;
}

/** What one unit would be told, and how urgent it is (lower first). */
interface Wish {
  key: string;
  units: number[];
  order: CommanderOrder;
  rank: number;
  /** puts the unit's memory back when the order isn't sent after all */
  undo?: () => void;
}

/** #945: a rule's recycling refused (Armata's refund) is tried again this long after */
const RECYCLE_AGAIN_S = 30;

const RANK = { engage: 0, back: 1, ride: 1, resell: 1, smoke: 2, go: 3, hold: 4, engagement: 5 } as const;

/** What a unit did with its orders at its last decision. */
export type UnitChoice = UnitIntent | "ride" | "cover" | "repair" | "serve";

const pointKey = (point: readonly number[]) => `${Math.round(point[0]! / 10) * 10},${Math.round(point[1]! / 10) * 10}`;

export class LiteSeat {
  readonly context: BattleContext;
  readonly side: string;
  readonly frame: SideFrame;
  /** rewards by slot so far */
  readonly rewards: number[] = new Array<number>(KINDS.length + 1).fill(0);
  kindOrders: KindOrder[] = KINDS.map(() => ({ ...DEFAULT_KIND_ORDER }));
  /** #733, with `splitZones`: each unit's zone (an index among the zones), kept from one word to the next */
  private readonly unitZones = new Map<number, number>();
  /** what the commander bought, by kind */
  readonly bought = Object.fromEntries(KINDS.map((kind) => [kind, 0])) as Record<UnitKind, number>;
  /** what it resold (Armata's refund), by kind */
  readonly resold = Object.fromEntries(KINDS.map((kind) => [kind, 0])) as Record<UnitKind, number>;
  /** its purchases made to counter a threat, in order */
  readonly counters: { kind: UnitKind; counters: Threat; timeS: number }[] = [];
  /** every unit of ours seen, and the other side's */
  readonly fielded = new Set<number>();
  readonly enemyFielded = new Set<number>();
  destroyed = 0;
  lost = 0;
  /**
   * #930: by kind, what its units did that the standoff judges (`standoff.ts`): rounds fired, at a target in reach on our
   * order, seconds within an enemy ground unit's reach, units lost. Counted in the fighting, whatever the rewards
   */
  readonly tally: Record<UnitKind, KindTally> = emptyTally();
  /** orders the game refused, and the latest reasons (by kind of order) */
  refused = 0;
  readonly refusals: Record<string, number> = {};
  /** seconds of battle when the fighting started (the preparation over); null: not yet */
  startS: number | null = null;
  situation: Situation | null = null;
  /** the commander's last inputs and outputs (the network card draws them) */
  readonly commanderInput = new Float32Array(ARMATA_COMMANDER_NET.inputs);
  readonly commanderOutput = new Float32Array(ARMATA_COMMANDER_NET.outputs);
  /** each unit's last decision: what its network saw and said, and what it chose (the battle watched draws them) */
  readonly decisions = new Map<number, { input: number[]; output: number[]; intent: UnitChoice }>();
  /** #733: the commander's decisions in words (with `explain`), each word that changed something */
  readonly notes: CommanderNote[] = [];
  private notesTaken = 0;
  /** the orders of its last word in the fighting (null: none yet), what the next note tells the change from */
  private toldOrders: (KindOrder | null)[] | null = null;

  private readonly options: SeatOptions;
  private readonly links?: PilotLinks;
  /** #733: each kind's unit rewards (the shared ones with its overrides), resolved once */
  private readonly kindWeights: ReturnType<typeof weightsByKind>;
  private readonly units = new Map<number, UnitMemory>();
  private readonly enemyStrength = new Map<number, number>();
  /** each objective's holder at the last look (a capture or a loss is a change of it) */
  private holders = new Map<string, Situation["objectives"][number]["owner"]>();
  /** the enemies whose weapons aimed at one of ours, this look and the last */
  private firingBefore = new Set<number>();
  private aimedBefore = new Map<number, Set<number>>();
  /** the enemy's units seen in its own view (id → its kind's key): one gone from it is destroyed */
  private readonly enemyUnits = new Map<number, string>();
  /** our units' kind keys (id → key), for the price of one lost */
  private readonly ownKeys = new Map<number, string>();
  /** the units counted destroyed or lost already (by the views; the match report, which comes only when a match ends
   * by itself, then adds only the others) */
  private readonly countedKills = new Set<string>();
  /** looks each unit has been missing from its side's view (one gone `GONE_LOOKS` looks in a row is gone for good) */
  private readonly enemyMissing = new Map<number, number>();
  private readonly ownMissing = new Map<number, number>();
  /** units last seen withdrawing ("own:id", "enemy:id"): a jet out of fuel leaving by its side's edge, or any unit its
   * side sent home for a refund (Armata's AI does with ground units); gone, it's neither a kill nor a loss (#733:
   * East's jets leaving were counted as our kills; #769: so were its refunded tanks and squads) */
  private readonly departing = new Set<string>();
  /** who last aimed at each enemy unit (its kill goes to them) */
  private readonly lastShooters = new Map<number, Set<number>>();
  private lastLookS: number | null = null;
  /** East's units identified (the fog's: what our units saw), their class and when last seen: its army as we know it */
  private enemySeen = new Map<number, { threat: Threat; lastS: number; at: readonly number[] }>();
  /** #945: where each enemy identified stood at the last look (a howitzer's "aim still") */
  private enemyBefore = new Map<number, readonly number[]>();
  /** counter purchases on their way: the next unit of the kind to take the field is the counter */
  private readonly counterQueue: { kind: UnitKind; counters: Threat; timeS: number }[] = [];
  /** whether the purchase of its last decision was a counter (at most one purchase a decision: its ack says) */
  private counterOrdered = false;
  /** the units it resold: going home, no more orders for them */
  private readonly refunded = new Set<number>();
  /** #945: when each unit a rule sends back to be recycled was last sent (a refund refused waits to be tried again) */
  private readonly recycleTried = new Map<number, number>();

  /** the units it resold (a duel's other seat doesn't count them destroyed) */
  get resoldIds(): ReadonlySet<number> {
    return this.refunded;
  }
  private resoldS = Number.NEGATIVE_INFINITY;
  /** the match's score margin (ours − theirs) at the last look: the commander is paid for its change */
  private margin: number | null = null;
  /** this look's: the units loitering in a quiet zone of ours, and each unit's ammunition (a share; 1: never runs out) */
  private loitering = new Set<number>();
  /** this look's garrisons: units that stay at a threatened zone of ours (unit → the zone) */
  private garrison = new Map<number, { center: Point; radius: number }>();
  /** when something flying of the enemy's was last identified (seconds of battle) */
  private airSeenS = Number.NEGATIVE_INFINITY;
  /** when each unit of ours took the field (seconds of battle) */
  private readonly arrivedS = new Map<number, number>();
  private ammo = new Map<number, number>();
  private commandedS = Number.NEGATIVE_INFINITY;
  private readonly preparation = startPreparation();
  private readonly unitInput = new Float32Array(ARMATA_UNIT_NET.inputs);
  private readonly unitOutput = new Float32Array(ARMATA_UNIT_NET.outputs);
  private readonly scratch: Float32Array;
  private zonePoints: { id: string; center: Point; radius: number }[] = [];

  constructor(options: SeatOptions) {
    this.options = options;
    if (options.links && options.links !== "off" && !options.script) this.links = new PilotLinks(options.links);
    this.kindWeights = weightsByKind(options.rewards);
    this.context = options.context;
    this.side = options.context.me.side;
    this.frame = sideFrame(options.context);
    this.scratch = new Float32Array(options.hidden);
  }

  /**
   * The match's outcome (#733): the commander is paid `win` for a win (minus for a loss), each kind that fought
   * `teamWin` (holding every zone ends a match: the whole side wins or loses it).
   */
  finish(outcome: "won" | "lost" | "draw"): void {
    const sign = outcome === "won" ? 1 : outcome === "lost" ? -1 : 0;
    if (!sign) return;
    const weights = this.options.rewards;
    this.rewards[COMMANDER_SLOT] = this.rewards[COMMANDER_SLOT]! + sign * weights.win;
    KINDS.forEach((kind, k) => {
      if (this.bought[kind] > 0) this.rewards[k] = this.rewards[k]! + sign * this.kindWeights[kind].teamWin;
    });
  }

  /** What the game made of this side's orders (`match.ts` passes it the step's acks, in the orders' order). */
  settle(orders: readonly { kind: string }[], acks: readonly { error?: { reason: string } | null; refused?: readonly { unit?: number; reason: { reason: string } }[] }[]): void {
    const count = (index: number, reason: string) => {
      this.refused += 1;
      const key = `${orders[index]?.kind ?? "order"}: ${reason}`;
      this.refusals[key] = (this.refusals[key] ?? 0) + 1;
    };
    acks.forEach((ack, index) => {
      const order = orders[index] as { kind: string; units?: number[]; variant?: string } | undefined;
      // a refund refused (whole, or for its unit): the unit stays ours, and isn't counted as resold
      if (order?.kind === "refund") {
        const refusedIds = ack.error ? (order.units ?? []) : (ack.refused ?? []).map((each) => (each as { unit?: number }).unit ?? -1);
        for (const id of refusedIds) {
          if (!this.refunded.delete(id)) continue;
          const memory = this.units.get(id);
          if (memory) this.resold[memory.kind] = Math.max(0, this.resold[memory.kind] - 1);
        }
      }
      // a counter purchase refused: forgotten (the next unit of its kind isn't it); an ordinary one leaves the queue be
      if (ack.error && order?.kind === "confirm_purchase" && order.variant && this.counterOrdered) {
        const kind = kindOfKey(this.context.units, order.variant);
        const queued = this.counterQueue.map((each) => each.kind).lastIndexOf(kind);
        if (queued >= 0) {
          const [dropped] = this.counterQueue.splice(queued, 1);
          const logged = this.counters.map((each) => each.kind === kind && each.counters === dropped!.counters).lastIndexOf(true);
          if (logged >= 0) this.counters.splice(logged, 1);
        }
      }
      // the whole order, or some of its units
      if (ack.error) count(index, ack.error.reason);
      for (const unit of ack.refused ?? []) count(index, unit.reason.reason);
    });
    this.counterOrdered = false;
  }

  private get cover(): CoverMap {
    return this.options.cover ?? NO_COVER;
  }

  /** In cover: inside a house (it occupies it), or in a tree line. */
  inCover(unit: OwnUnit): boolean {
    if (unit.hold?.host.kind === "building") return true;
    return !unit.hold && inTreeLine(this.cover, unit.position[0], unit.position[1]);
  }

  /** The cover a unit could take: a squad a house or a tree line, a vehicle a tree line (null: none within `within`). */
  private coverFor(unit: OwnUnit, kind: UnitKind, within: number): { building: number | null; point: Point; metres: number } | null {
    if (AIRBORNE.has(kind)) return null;
    const trees = nearestTreeLine(this.cover, unit.position[0], unit.position[1], within);
    const house = kind === "infantry" ? nearestBuilding(this.cover, unit.position[0], unit.position[1], within) : null;
    if (house && (!trees || house.metres <= trees.metres)) return { building: house.id, point: house.point, metres: house.metres };
    return trees ? { building: null, point: [Math.round(trees.point[0]), Math.round(trees.point[1])], metres: trees.metres } : null;
  }

  /** a unit's price in `PRICE_UNIT`s (the catalogue's; an unknown one: one) */
  private priceOf(key: string): number {
    const cost = this.context.units[key]?.cost;
    return cost ? cost / PRICE_UNIT : 1;
  }

  /** a point kept inside the map (a move beyond its edge is refused as out_of_bounds) */
  private inside(point: readonly number[]): Point {
    const [width, height] = this.context.mapSize;
    const clamp = (value: number, max: number) => Math.round(Math.max(EDGE_M, Math.min(max - EDGE_M, value)));
    return [clamp(point[0]!, width), clamp(point[1]!, height)];
  }

  /** a unit's kind (lite's) as this side knows it; null: not one of its own */
  /** #945: why a unit played by a deterministic expert chose what it did (null: a network's or a script's unit) */
  reasonOf(unitId: number): string | null {
    const kind = this.kindOf(unitId);
    if (!kind) return null;
    return this.options.experts?.find((expert) => expert.kinds.includes(kind))?.reason(unitId) ?? null;
  }

  kindOf(unitId: number): UnitKind | null {
    return this.units.get(unitId)?.kind ?? null;
  }

  /** #945: a unit's order as last sent (its key: `attack:<enemy id>`, `stop`, `move:…`…); null: none, or not one of its own */
  orderOf(unitId: number): string | null {
    return this.units.get(unitId)?.key ?? null;
  }

  /** where a unit is sent now (its kind's zone, its own spot there) */
  goalFor(unitId: number): Point | null {
    const kind = this.kindOf(unitId);
    return kind ? this.goalOf(unitId, kind) : null;
  }

  /** the zones as this side names them (right, middle, left): their objectives' ids and centres */
  get zones(): readonly { id: string; center: Point; radius: number }[] {
    return this.zonePoints;
  }

  /** seconds of fighting so far (0 in the preparation) */
  fightingS(timeS: number): number {
    return this.startS === null ? 0 : Math.max(0, timeS - this.startS);
  }

  private stanceOf(kind: UnitKind): number {
    return this.kindOrders[KINDS.indexOf(kind)]!.stance;
  }

  private mine(view: PlainView): OwnUnit[] {
    return view.own.filter((unit) => unit.owner === null || unit.owner === this.context.me.index);
  }

  /** The zones: Armata's objectives nearest the side's entry (at most `ZONES`), right to left as it faces the enemy. */
  private zonesOf(situation: Situation): { id: string; center: Point; radius: number }[] {
    const radius = (id: string) => this.context.objectives.find((objective) => objective.id === id)?.radius ?? 50;
    return frontZones(situation.objectives)
      .sort((a, b) => place(this.frame, a.at)[0] - place(this.frame, b.at)[0])
      .map((objective) => ({ id: objective.id, center: objective.at, radius: radius(objective.id) }));
  }

  /** Where a unit's order sends it: a spot of its own in its kind's zone (the entry when the map has none). */
  private goalOf(unitId: number, kind: UnitKind): Point {
    // a garrison of a threatened zone of ours stays there, whatever its kind's order (#733: a whole kind sent elsewhere
    // left the last zone held empty, East took all three, which ends a match)
    const kept = this.garrison.get(unitId);
    if (kept) return this.inside(spotOf(unitId, kept.center, kept.radius));
    const zone = this.zonePoints[Math.min(this.zoneIndexOf(unitId, kind), this.zonePoints.length - 1)];
    if (!zone) return [this.frame.home[0], this.frame.home[1]];
    // a helicopter takes no zone: it watches over its zone from OVERWATCH_M back, towards its side's entry
    if (kind === "helicopter") return this.inside(spotOf(unitId, backFrom(this.frame, zone.center, OVERWATCH_M), OVERWATCH_SPREAD_M));
    return this.inside(spotOf(unitId, zone.center, zone.radius));
  }

  /**
   * A unit's zone (an index among the zones): its kind's, or (`splitZones`) its own share of its kind's split; a unit
   * new since the commander's last word gets its place now.
   */
  zoneIndexOf(unitId: number, kind: UnitKind): number {
    const order = this.kindOrders[KINDS.indexOf(kind)]!;
    if (!this.options.splitZones || !order.shares) return order.zone;
    const zone = this.unitZones.get(unitId);
    if (zone !== undefined) return zone;
    this.splitKind(kind);
    return this.unitZones.get(unitId) ?? order.zone;
  }

  /** A kind's units split across the zones by its shares (those that had a zone keep it while it has room). */
  private splitKind(kind: UnitKind): void {
    const order = this.kindOrders[KINDS.indexOf(kind)]!;
    if (!order.shares) return;
    const members = [...this.units].filter(([, memory]) => memory.kind === kind).map(([id]) => id);
    for (const [id, zone] of splitZones(members, order.shares, this.unitZones)) this.unitZones.set(id, zone);
  }

  /** The rewards since the last look: what the units did, and the commander's. */
  observe(look: SeatLook): void {
    const weights = this.options.rewards;
    const dt = this.lastLookS === null ? 0 : look.timeS - this.lastLookS;
    this.lastLookS = look.timeS;
    const situation = buildSituation(this.context, look.view);
    this.situation = situation;
    this.zonePoints = this.zonesOf(situation);
    if (this.startS === null && situation.phase !== "preparation" && situation.phase !== "unknown") this.startS = look.timeS;
    const own = this.mine(look.view);
    const add = (kind: UnitKind, value: number) => {
      const slot = KINDS.indexOf(kind);
      this.rewards[slot] = this.rewards[slot]! + value;
    };
    const commander = (value: number) => {
      this.rewards[COMMANDER_SLOT] = this.rewards[COMMANDER_SLOT]! + value;
    };

    // each unit's ammunition, as the frame has it (a share of the most it carried)
    this.ammo = new Map(look.frame.units.filter((unit) => unit.side === this.side).map((unit) => [unit.id, unit.ammo === undefined ? 1 : unit.ammo / 100]));

    // who aimed at whom (this look's and the last: a round hits a while after it's fired)
    const aimed = new Map<number, Set<number>>();
    for (const unit of look.frame.units) {
      if (unit.side !== this.side) continue;
      for (const target of unit.targets ?? []) {
        if (target.kind !== "unit" || target.side === this.side) continue;
        const shooters = aimed.get(target.id) ?? new Set<number>();
        shooters.add(unit.id);
        aimed.set(target.id, shooters);
      }
    }

    // the enemies firing at one of ours (their weapons aimed at it): stopping them counts double
    const firing = new Set<number>();
    for (const unit of look.frame.units) {
      if (unit.side === this.side) continue;
      if ((unit.targets ?? []).some((target) => target.kind === "unit" && target.side === this.side)) firing.add(unit.id);
    }

    // damage done: each enemy's loss of strength, shared by those who aimed at it
    if (look.enemy) {
      const enemies = look.enemy.own;
      for (const enemy of enemies) {
        this.enemyFielded.add(enemy.id);
        const now = strengthOf(enemy, this.context.units[enemy.kind]);
        const before = this.enemyStrength.get(enemy.id);
        this.enemyStrength.set(enemy.id, now);
        if (before === undefined || now >= before) continue;
        const shooters = new Set([...(aimed.get(enemy.id) ?? []), ...(this.aimedBefore.get(enemy.id) ?? [])]);
        const credited = [...shooters].filter((id) => this.units.has(id));
        const defending = firing.has(enemy.id) || this.firingBefore.has(enemy.id) ? DEFENDING : 1;
        const threat = threatOf(this.context.units, enemy.kind);
        for (const id of credited) {
          const memory = this.units.get(id)!;
          add(memory.kind, (this.kindWeights[memory.kind].damage * defending * (before - now) * (1 + this.stanceOf(memory.kind) / 2)) / credited.length);
          // a counter hurting what it was bought against
          if (memory.counters === threat) add(memory.kind, (this.kindWeights[memory.kind].counter * (before - now)) / credited.length);
        }
      }
    }

    // kills and losses, as the views show them (#733: Armata's match report comes only when a match ends by itself, and
    // a training's battles are cut before): a unit missing from its side's view `GONE_LOOKS` looks in a row is
    // destroyed, unless it was resold (a view that comes back empty for a look is a hiccup, not a massacre)
    for (const [id, shooters] of aimed) this.lastShooters.set(id, shooters);
    // a unit withdrawing leaves (a jet out of fuel, to its side's edge; any unit refunded, home): when it's gone, nobody
    // destroyed it (one shot down on its way out counts when the match report names it)
    for (const unit of own) if (unit.withdrawing) this.departing.add(`own:${unit.id}`);
    for (const enemy of look.enemy?.own ?? []) if (enemy.withdrawing) this.departing.add(`enemy:${enemy.id}`);
    if (look.enemy) {
      const present = new Set(look.enemy.own.map((enemy) => enemy.id));
      for (const [id, key] of [...this.enemyUnits]) {
        if (present.has(id)) {
          this.enemyMissing.delete(id);
          continue;
        }
        const missing = (this.enemyMissing.get(id) ?? 0) + 1;
        this.enemyMissing.set(id, missing);
        if (missing < GONE_LOOKS) continue;
        this.enemyUnits.delete(id);
        this.enemyMissing.delete(id);
        if (this.countedKills.has(`enemy:${id}`) || look.enemyResold?.has(id) || this.departing.has(`enemy:${id}`)) continue;
        this.countedKills.add(`enemy:${id}`);
        this.destroyed += 1;
        commander(weights.teamKill * this.priceOf(key));
        if (threatOf(this.context.units, key) === "tank") commander(weights.armourKill * this.priceOf(key));
        // the kill goes to those who last aimed at it
        const shooters = [...(this.lastShooters.get(id) ?? [])].filter((shooter) => this.units.has(shooter));
        for (const shooter of shooters) {
          const kind = this.units.get(shooter)!.kind;
          add(kind, (this.kindWeights[kind].kill * (1 + this.stanceOf(kind) / 2)) / shooters.length);
        }
      }
      for (const enemy of look.enemy.own) this.enemyUnits.set(enemy.id, enemy.kind);
    }
    {
      const present = new Set(own.map((unit) => unit.id));
      for (const [id, memory] of [...this.units]) {
        if (present.has(id)) {
          this.ownMissing.delete(id);
          continue;
        }
        const missing = (this.ownMissing.get(id) ?? 0) + 1;
        this.ownMissing.set(id, missing);
        if (missing < GONE_LOOKS) continue;
        // gone for good: forgotten, and a loss unless resold (or the match report had it already)
        this.units.delete(id);
        this.decisions.delete(id);
        this.ownMissing.delete(id);
        if (this.refunded.has(id) || this.countedKills.has(`own:${id}`) || this.departing.has(`own:${id}`)) continue;
        this.countedKills.add(`own:${id}`);
        this.lost += 1;
        this.tally[memory.kind].lost += 1;
        commander(weights.teamLoss * this.priceOf(this.ownKeys.get(id) ?? ""));
        add(memory.kind, this.kindWeights[memory.kind].death * (1 - this.stanceOf(memory.kind) / 2));
      }
      for (const unit of own) this.ownKeys.set(unit.id, unit.kind);
    }

    // this look's aims, for the next (a round hits a while after it's fired)
    this.aimedBefore = aimed;
    this.firingBefore = firing;

    // kills and losses the match report has that the views didn't show (its end)
    for (const kill of look.kills) {
      const counted = kill.victim.id === null ? null : `${kill.victim.side === this.side ? "own" : "enemy"}:${kill.victim.id}`;
      if (counted && this.countedKills.has(counted)) continue;
      if (counted) this.countedKills.add(counted);
      if (kill.victim.side === this.side) {
        this.lost += 1;
        // weighed by its price: an Apache lost is four squads lost (`PRICE_UNIT` credits a unit)
        commander(weights.teamLoss * this.priceOf(kill.victim.kind));
        const victim = kill.victim.id === null ? undefined : this.units.get(kill.victim.id);
        const kind = victim?.kind ?? kindOfKey(this.context.units, kill.victim.kind);
        this.tally[kind].lost += 1;
        add(kind, this.kindWeights[kind].death * (1 - this.stanceOf(kind) / 2));
      } else {
        this.destroyed += 1;
        commander(weights.teamKill * this.priceOf(kill.victim.kind));
        if (threatOf(this.context.units, kill.victim.kind) === "tank") commander(weights.armourKill * this.priceOf(kill.victim.kind));
        if (kill.killer?.side === this.side && kill.killer.id !== null) {
          const killer = this.units.get(kill.killer.id);
          if (killer) add(killer.kind, this.kindWeights[killer.kind].kill * (1 + this.stanceOf(killer.kind) / 2));
        }
      }
    }

    // threats: who has an enemy near (cover pays then), who is in contact (an enemy within its reach: others support it)
    const reachOf = (unit: OwnUnit) => this.context.units[unit.kind]?.rangeM ?? DEFAULT_REACH_M;
    const enemyWithin = (at: readonly number[], metres: number) => situation.enemies.some((enemy) => distanceM(enemy.at, at) <= metres);
    const inContact = own.filter((unit) => !unit.hold && enemyWithin(unit.position, reachOf(unit)));
    // quiet zones of ours (held, nobody taking it, no enemy or contact near): the units beyond their garrison loiter
    const loitering = new Set<number>();
    for (const objective of situation.objectives) {
      if (objective.owner !== "us" || objective.capturing === "them" || objective.contested) continue;
      const threatened = enemyWithin(objective.at, QUIET_M) || situation.contacts.some((contact) => distanceM(contact.at, objective.at) <= QUIET_M);
      if (threatened) continue;
      const there = own
        .filter((unit) => !this.flies(unit) && distanceM(unit.position, objective.at) <= ZONE_NEAR_M)
        .sort((a, b) => distanceM(a.position, objective.at) - distanceM(b.position, objective.at) || a.id - b.id);
      for (const unit of there.slice(GARRISON)) loitering.add(unit.id);
    }
    this.loitering = loitering;
    // the garrison of each zone of ours under threat (an enemy or contact within QUIET_M, or being taken): the two ground
    // units nearest its centre stay there
    const garrison = new Map<number, { center: Point; radius: number }>();
    // (#945: on a map of more zones than the commander's three, a zone of ours behind the front keeps its garrison
    // quiet or not: the front moved on, and nobody would be there when East comes)
    const behind = new Set(situation.objectives.length > ZONES ? situation.objectives.filter((objective) => objective.owner === "us" && !this.zonePoints.some((zone) => zone.id === objective.id)).map((objective) => objective.id) : []);
    for (const objective of situation.objectives) {
      if (objective.owner !== "us") continue;
      const threatened =
        behind.has(objective.id) ||
        objective.capturing === "them" ||
        objective.contested ||
        enemyWithin(objective.at, QUIET_M) ||
        situation.contacts.some((contact) => distanceM(contact.at, objective.at) <= QUIET_M);
      if (!threatened) continue;
      const radius = this.context.objectives.find((each) => each.id === objective.id)?.radius ?? 50;
      own
        .filter((unit) => !unit.hold && !this.flies(unit) && !this.refunded.has(unit.id) && distanceM(unit.position, objective.at) <= ZONE_NEAR_M)
        .sort((a, b) => distanceM(a.position, objective.at) - distanceM(b.position, objective.at) || a.id - b.id)
        .slice(0, GARRISON)
        .forEach((unit) => garrison.set(unit.id, { center: objective.at, radius }));
    }
    this.garrison = garrison;
    if (situation.enemies.some((enemy) => {
      const threat = threatOf(this.context.units, enemy.kind);
      return threat === "helicopter" || threat === "aircraft";
    })) this.airSeenS = look.timeS;
    this.rememberEnemies(situation, look.timeS);
    const takingZone = (unit: OwnUnit) =>
      situation.objectives.some((objective) => objective.owner !== "us" && distanceM(unit.position, objective.at) <= (this.context.objectives.find((each) => each.id === objective.id)?.radius ?? 50) + TAKE_SLACK_M);
    // the supply trucks of ours (a unit whose strength or ammunition rises within their reach was served by them)
    const trucks = own.filter((unit) => kindOfKey(this.context.units, unit.kind) === "supply");
    // #930: each unit's rounds left (its side's raw view: the frame's ammunition is a rounded share); none: not known
    const rounds = look.raw === undefined ? null : roundsOf(look.raw);

    // following orders: metres nearer to where each unit is sent; a howitzer standing with a target in range
    for (const unit of own) {
      this.fielded.add(unit.id);
      let memory = this.units.get(unit.id);
      if (!memory) {
        const kind = kindOfKey(this.context.units, unit.kind);
        // a counter purchase of this kind on its way: this is it (not a carrier come with a squad aboard; the queue
        // forgets a purchase that hasn't come in COUNTER_WAIT_S)
        while (this.counterQueue.length && look.timeS - this.counterQueue[0]!.timeS > COUNTER_WAIT_S) this.counterQueue.shift();
        const carrying = own.some((other) => other.hold?.host.id === unit.id);
        const queued = carrying ? -1 : this.counterQueue.findIndex((each) => each.kind === kind);
        const counters = queued >= 0 ? this.counterQueue.splice(queued, 1)[0]!.counters : null;
        const strength = strengthOf(unit, this.context.units[unit.kind]);
        memory = { kind, counters, seenStrength: strength, seenAmmo: this.ammo.get(unit.id) ?? 1, key: null, sentS: Number.NEGATIVE_INFINITY, smokeS: Number.NEGATIVE_INFINITY, deployed: false, strength, goal: null, goalM: null, rounds: rounds?.get(unit.id) ?? null };
        this.units.set(unit.id, memory);
        this.arrivedS.set(unit.id, look.timeS);
        // every unit of a side is one it bought: counted as it takes the field (an order the game refused isn't)
        this.bought[memory.kind] += 1;
      }
      // served by a supply truck: what it got back (strength, ammunition) pays the trucks near it
      const strengthNow = strengthOf(unit, this.context.units[unit.kind]);
      const ammoNow = this.ammo.get(unit.id) ?? 1;
      const gained = Math.max(0, strengthNow - memory.seenStrength) + Math.max(0, ammoNow - memory.seenAmmo);
      memory.seenStrength = strengthNow;
      memory.seenAmmo = ammoNow;
      if (gained > 0 && memory.kind !== "supply" && trucks.some((truck) => distanceM(truck.position, unit.position) <= SERVICE_M + 10)) add("supply", this.kindWeights["supply"].resupply * gained);
      // #930: the rounds it fired since the last look (a rise is a truck's rearming)
      const roundsNow = rounds?.get(unit.id) ?? null;
      const fired = memory.rounds !== null && roundsNow !== null ? Math.max(0, memory.rounds - roundsNow) : 0;
      memory.rounds = roundsNow;
      if (this.startS === null) continue;
      const goal = this.goalOf(unit.id, memory.kind);
      const metres = distanceM(unit.position, goal);
      if (memory.goal && memory.goalM !== null && pointKey(memory.goal) === pointKey(goal)) add(memory.kind, this.kindWeights[memory.kind].follow * (memory.goalM - metres));
      memory.goal = goal;
      memory.goalM = metres;
      if (dt > 0) {
        // cover: a house it occupies, or a tree line (a ground unit's: helicopters fly), with an enemy in reach
        if (!AIRBORNE.has(memory.kind) && this.inCover(unit) && enemyWithin(unit.position, Math.max(THREAT_M, reachOf(unit)))) add(memory.kind, this.kindWeights[memory.kind].cover * dt);
        // standing in a quiet zone of ours beyond its garrison
        if (loitering.has(unit.id)) add(memory.kind, this.kindWeights[memory.kind].loiter * dt);
        // standing in a zone not (yet) ours: taking it, or contesting it (a ground unit's: only they take zones)
        if (!AIRBORNE.has(memory.kind) && !unit.hold && takingZone(unit)) add(memory.kind, this.kindWeights[memory.kind].take * dt);
        // near a friend in contact: supporting it
        if (!unit.hold && inContact.some((friend) => friend.id !== unit.id && distanceM(friend.position, unit.position) <= SUPPORT_M)) add(memory.kind, this.kindWeights[memory.kind].support * dt);
      }
      // #930, the standoff (`standoff.ts`): within an identified enemy ground unit's reach, on the ground (the support
      // kinds are charged for it: a penalty only, never a pay); and a howitzer's rounds at the enemy it was told to attack,
      // identified and in its reach, paid by how far it stands from the nearest enemy ground unit (no round, no pay)
      const threat = this.groundThreat(unit, situation);
      if (dt > 0 && threat.exposed && !unit.hold) {
        this.tally[memory.kind].exposedS += dt;
        if (STANDOFF_KINDS.has(memory.kind)) add(memory.kind, Math.min(0, this.kindWeights[memory.kind].exposed) * dt);
      }
      if (fired > 0) {
        this.tally[memory.kind].fired += fired;
        const target = memory.kind === "artillery" ? this.attackedInReach(unit, memory, situation) : null;
        if (target) {
          this.tally.artillery.aimed += fired;
          add("artillery", this.kindWeights.artillery.fire * fired * standoffOf(Math.min(threat.nearestM, distanceM(target, unit.position))));
        }
      }
      // #945: standing and firing at a target in reach (a howitzer firing is "idle" too: standing alone isn't paid);
      // #930: a new training's `steady` is 0 (`fire` pays the rounds instead): an empty gun on an attack order was paid
      if (memory.kind === "artillery" && unit.state === "idle" && dt > 0 && memory.key?.startsWith("attack:")) {
        const reach = this.context.units[unit.kind]?.rangeM ?? 0;
        const aimed = Number(memory.key.slice("attack:".length));
        if (situation.enemies.some((enemy) => enemy.id === aimed && distanceM(enemy.at, unit.position) <= reach)) add("artillery", this.kindWeights["artillery"].steady * dt);
      }
    }
    // (the units gone are forgotten above, once they've been missing GONE_LOOKS looks)

    // the commander: the match's score margin as it moves (Armata's points for zones held: sitting it out costs what the
    // enemy scores)
    if (situation.scores) {
      const margin = situation.scores.us - situation.scores.them;
      if (this.margin !== null) commander(weights.score * (margin - this.margin));
      this.margin = margin;
    }
    // the commander: each zone taken and lost; holding pays only while a zone is threatened (a quiet one is no merit)
    for (const objective of situation.objectives) {
      const before = this.holders.get(objective.id);
      this.holders.set(objective.id, objective.owner);
      if (this.startS === null || before === undefined || before === objective.owner) continue;
      if (objective.owner === "us") commander(weights.capture);
      else if (before === "us") commander(weights.zoneLost);
    }
    if (dt > 0 && this.startS !== null) {
      const threatenedHeld = situation.objectives.filter(
        (objective) =>
          objective.owner === "us" &&
          (objective.capturing === "them" ||
            objective.contested ||
            enemyWithin(objective.at, QUIET_M) ||
            situation.contacts.some((contact) => distanceM(contact.at, objective.at) <= QUIET_M)),
      ).length;
      commander(weights.teamZone * dt * threatenedHeld);
      // #945: Armata's way to win, more than half the zones: paid while ours, taken while East's (2 of 3, 3 of 5, 4 of 7)
      const zones = situation.objectives.length;
      const ours = situation.objectives.filter((objective) => objective.owner === "us").length;
      const theirs = situation.objectives.filter((objective) => objective.owner === "them").length;
      if (zones) commander((weights.majority ?? 0) * dt * ((ours * 2 > zones ? 1 : 0) - (theirs * 2 > zones ? 1 : 0)));
    }
  }

  /** The orders for now (after `observe` of the same look): the commander's every `COMMAND_EVERY_S`, the units' every look. */
  decide(look: SeatLook): CommanderOrder[] {
    const situation = this.situation ?? buildSituation(this.context, look.view);
    if (situation.result || situation.phase === "finished") return [];
    const orders: CommanderOrder[] = [];
    if (this.links) {
      const active = this.mine(look.view).filter((unit) => !unit.hold && !this.refunded.has(unit.id));
      this.links.advance(this.frame, new Set(active.map((unit) => unit.id)));
    }
    if (look.timeS - this.commandedS >= COMMAND_EVERY_S - 1e-6) {
      this.commandedS = look.timeS;
      orders.push(...this.command(look, situation));
    }
    addReady(situation, orders, this.preparation);
    if (situation.phase === "preparation") return orders;
    const budget = Math.max(1, Math.floor(this.context.rules.ordersPerS)) - orders.length;
    return [...orders, ...this.unitOrders(look, situation, budget)];
  }

  /** The commander's word: each kind's zone and stance, and maybe a purchase. */
  private command(look: SeatLook, situation: Situation): CommanderOrder[] {
    const params = this.options.brains[COMMANDER_SLOT];
    const script = this.options.script;
    if (!params && !script) return [];
    const run = script ? (input: Float32Array, out: Float32Array) => script.commander(input, out) : (input: Float32Array, out: Float32Array) => forward(params!, this.options.hidden, input, this.scratch, out);
    this.commanderFeatures(look, situation, this.commanderInput);
    run(this.commanderInput, this.commanderOutput);
    this.kindOrders = kindOrdersOf(this.commanderOutput, Math.max(1, this.zonePoints.length));
    // #733: each kind split across the zones anew (by its new shares; units keep their zone where they can)
    if (this.options.splitZones) {
      for (const id of [...this.unitZones.keys()]) if (!this.units.has(id)) this.unitZones.delete(id);
      for (const kind of KINDS) this.splitKind(kind);
    }
    const wallet = situation.wallet;
    if (!wallet) return [];
    const fielded = (wallet.units ?? situation.own.length) + wallet.pending.length;
    const cap = wallet.cap ?? this.context.rules.maxUnits ?? Infinity;
    const buys = KINDS.map((kind) => this.buyOf(kind, situation));
    const offered = (kind: UnitKind) => fielded < cap && !!buys[KINDS.indexOf(kind)];
    const canBuy = (kind: UnitKind) => offered(kind) && buys[KINDS.indexOf(kind)]!.cost <= wallet.credits;
    // its army by kind: on the field (aboard too) and on the way
    const have = KINDS.map(
      (kind) =>
        this.mine(look.view).filter((unit) => kindOfKey(this.context.units, unit.kind) === kind).length +
        wallet.pending.filter((purchase) => kindOfKey(this.context.units, purchase.kind) === kind).length,
    );
    const orders: CommanderOrder[] = [];
    const resell = this.resellNow(look, situation);
    if (resell) orders.push(resell);
    const forced = wallet.credits >= SPEND_ANYWAY;
    // #930: a drill's kind short of its count first (saved for while it can't pay)
    const drilled = KINDS.find((kind, k) => (this.options.drill?.[kind] ?? 0) > have[k]! && offered(kind));
    // the kind its army wants most, saved for while it can't pay (not the cheapest bought whenever its price comes in)
    const purchase = drilled
      ? canBuy(drilled)
        ? { kind: drilled, counters: null }
        : null
      : purchaseOf(this.commanderOutput, canBuy, have, this.threatWorth(situation), forced, offered);
    if (this.options.explain && this.startS !== null) {
      const resoldId = resell?.kind === "refund" ? resell.units[0] : undefined;
      const note = explainDecision({
        run,
        input: this.commanderInput,
        output: this.commanderOutput,
        timeS: this.fightingS(look.timeS),
        before: this.toldOrders,
        after: this.kindOrders,
        zones: Math.max(1, this.zonePoints.length),
        have,
        purchase,
        forced: forced && this.commanderOutput[SPEND_OUT]! <= 0,
        resold: resoldId === undefined ? null : (this.units.get(resoldId)?.kind ?? null),
        split: this.options.splitZones,
      });
      // a kind not fielded isn't told: it is, whole, once it's fielded
      this.toldOrders = this.kindOrders.map((order, k) => ((have[k] ?? 0) > 0 ? { ...order } : null));
      if (note.lines.length) this.notes.push(note);
    }
    if (!purchase) return orders;
    const buy = buys[KINDS.indexOf(purchase.kind)]!;
    this.counterOrdered = purchase.counters !== null;
    if (purchase.counters) {
      this.counterQueue.push({ kind: purchase.kind, counters: purchase.counters, timeS: look.timeS });
      this.counters.push({ kind: purchase.kind, counters: purchase.counters, timeS: this.fightingS(look.timeS) });
    }
    const zone = this.zonePoints[Math.min(this.kindOrders[KINDS.indexOf(purchase.kind)]!.zone, this.zonePoints.length - 1)];
    orders.push({ kind: "confirm_purchase", variant: buy.variant, carrier: buy.carrier, destination: zone ? zone.center : [this.frame.home[0], this.frame.home[1]] });
    return orders;
  }

  /** The notes written since the last time they were taken (the battle shown's frames carry them). */
  takeNotes(): CommanderNote[] {
    const fresh = this.notes.slice(this.notesTaken);
    this.notesTaken = this.notes.length;
    return fresh;
  }

  /** The enemy it has identified, by threat: what each is worth (credits). */
  threats(situation: Situation): Record<Threat, number> {
    return this.threatWorth(situation);
  }

  private threatWorth(situation: Situation): Record<Threat, number> {
    const worth = Object.fromEntries(THREATS.map((threat) => [threat, 0])) as Record<Threat, number>;
    for (const enemy of situation.enemies) worth[threatOf(this.context.units, enemy.kind)] += enemy.cost ?? this.context.units[enemy.kind]?.cost ?? 100;
    return worth;
  }

  /** Air defence with nothing flying identified: it answers nothing now. */
  private idleAirDefence(own: OwnUnit[], situation: Situation): OwnUnit[] {
    const worth = this.threatWorth(situation);
    // nothing flying identified now, nor for AIR_IDLE_S (jets come and go: air defence bought for them was resold at once)
    if (worth.helicopter > 0 || worth.aircraft > 0 || (this.lastLookS ?? 0) - this.airSeenS < AIR_IDLE_S) return [];
    return own.filter((unit) => kindOfKey(this.context.units, unit.kind) === "airDefense");
  }

  /**
   * "resell" above 0.5: Armata's refund (the unit drives home for part of its price) of its least useful unit: a
   * loiterer in a quiet zone of ours, or air defence with nothing flying identified; the dearest of them. At most
   * one every RESELL_EVERY_S.
   */
  private resellNow(look: SeatLook, situation: Situation): CommanderOrder | null {
    if (this.commanderOutput[RESELL_OUT]! <= 0.5 || this.startS === null || look.timeS - this.resoldS < RESELL_EVERY_S) return null;
    const all = this.mine(look.view);
    // not a passenger, nor a carrier with its squad aboard (it would take it home)
    const own = all.filter((unit) => !unit.hold && !this.refunded.has(unit.id) && !all.some((other) => other.hold?.host.id === unit.id));
    const idle = new Set([...this.loitering, ...this.idleAirDefence(own, situation).map((unit) => unit.id)]);
    const costOf = (unit: OwnUnit) => this.context.units[unit.kind]?.cost ?? 0;
    // on the field RESELL_AFTER_S at least (a unit just bought isn't idle: it's on its way)
    const settled = (unit: OwnUnit) => look.timeS - (this.arrivedS.get(unit.id) ?? look.timeS) >= RESELL_AFTER_S;
    const pick = own.filter((unit) => idle.has(unit.id) && settled(unit) && !this.garrison.has(unit.id)).sort((a, b) => costOf(b) - costOf(a) || a.id - b.id)[0];
    if (!pick) return null;
    this.resoldS = look.timeS;
    this.refunded.add(pick.id);
    const memory = this.units.get(pick.id);
    if (memory) this.resold[memory.kind] += 1;
    return { kind: "refund", units: [pick.id] };
  }

  /**
   * What buying a kind means in this match: the faction's machine of that kind when the match offers it, else the
   * cheapest it offers of that kind; a squad aboard its carrier (Armata sells no squad on foot: "not_offered"). A match
   * may narrow the shop (`offered`: what may be bought, a squad with the carrier it rides in): then only that. Null:
   * none of the kind.
   */
  private buyOf(kind: UnitKind, situation: Situation): { variant: string; carrier: string | null; cost: number } | null {
    const units = this.context.units;
    const costOf = (key: string | null) => (key ? (units[key]?.cost ?? Infinity) : 0);
    // a squad only aboard a carrier (Armata sells none on foot): the faction's IFV
    const carrier = squadCarrierOf(this.context.me.faction);
    const items = situation.offered
      ? situation.offered.map((offer) => ({ variant: offer.kind, carrier: offer.carrier, cost: costOf(offer.kind) + costOf(offer.carrier) }))
      : this.context.shop.map((item) => (units[item.key]?.squadSize ? { variant: item.key, carrier, cost: item.cost + costOf(carrier) } : { variant: item.key, carrier: null, cost: item.cost }));
    const ofKind = items.filter((item) => Number.isFinite(item.cost) && kindOfKey(units, item.variant) === kind);
    if (!ofKind.length) return null;
    const own = variantsOf(this.context.me.faction)[kind];
    const byCost = (a: { cost: number; variant: string }, b: { cost: number; variant: string }) => a.cost - b.cost || a.variant.localeCompare(b.variant);
    return ofKind.filter((item) => item.variant === own).sort(byCost)[0] ?? ofKind.sort(byCost)[0]!;
  }

  /**
   * East's army as seen: each unit identified now (the fog's: what our units see), remembered `SEEN_FORGET_S` once out
   * of sight. Each look in training (`observe`) and each decision (an agent's game has no rewards, no `observe`).
   */
  private rememberEnemies(situation: Situation, timeS: number): void {
    for (const enemy of situation.enemies) this.enemySeen.set(enemy.id, { threat: threatOf(this.context.units, enemy.kind), lastS: timeS, at: enemy.at });
    for (const [id, seen] of this.enemySeen) if (timeS - seen.lastS > SEEN_FORGET_S) this.enemySeen.delete(id);
  }

  commanderFeatures(look: SeatLook, situation: Situation, out: Float32Array): void {
    this.rememberEnemies(situation, look.timeS);
    let index = 0;
    const put = (value: number) => {
      out[index] = Number.isFinite(value) ? value : 0;
      index += 1;
    };
    const wallet = situation.wallet;
    const cap = wallet?.cap ?? this.context.rules.maxUnits ?? 30;
    const own = this.mine(look.view);
    put(1);
    // (at most 1: a battle played past the length the networks trained on, #945's home page, reads as its end)
    put(Math.min(1, this.fightingS(look.timeS) / this.options.duration));
    put(situation.phase === "preparation" ? 1 : 0);
    put((wallet?.credits ?? 0) / 1000);
    put((wallet?.incomePerMinute ?? 0) / 400);
    put((wallet?.units ?? own.length) / Math.max(1, cap));
    put((wallet?.pending.length ?? 0) / 5);
    for (let zone = 0; zone < ZONES; zone += 1) {
      const point = this.zonePoints[zone];
      const objective = point ? situation.objectives.find((each) => each.id === point.id) : undefined;
      if (!point || !objective) {
        for (let i = 0; i < 8; i += 1) put(0);
        continue;
      }
      put(1);
      put(objective.owner === "us" ? 1 : objective.owner === "them" ? -1 : 0);
      put(objective.capturing === "us" ? objective.progress : objective.capturing === "them" ? -objective.progress : 0);
      // only ground units take a zone; helicopters apart
      put(own.filter((unit) => !this.flies(unit) && distanceM(unit.position, point.center) <= ZONE_NEAR_M).length / 5);
      put(own.filter((unit) => this.flies(unit) && distanceM(unit.position, point.center) <= ZONE_NEAR_M).length / 5);
      put(situation.enemies.filter((enemy) => distanceM(enemy.at, point.center) <= ZONE_NEAR_M * 1.5).length / 5);
      const [across, ahead] = place(this.frame, point.center);
      put(across);
      put(ahead);
    }
    for (const kind of KINDS) put(own.filter((unit) => kindOfKey(this.context.units, unit.kind) === kind).length / 5);
    for (const threat of THREATS) put(situation.enemies.filter((enemy) => threatOf(this.context.units, enemy.kind) === threat).length / 5);
    const worth = this.threatWorth(situation);
    for (const threat of THREATS) put(worth[threat] / 1000);
    put(situation.contacts.length / 10);
    put(this.destroyed / 10);
    put(this.lost / 10);
    put(situation.scores ? (situation.scores.us - situation.scores.them) / 500 : 0);
    const share = (count: number) => (own.length ? count / own.length : 0);
    put(share(own.filter((unit) => (this.ammo.get(unit.id) ?? 1) < SHORT_BELOW).length));
    put(share(own.filter((unit) => strengthOf(unit, this.context.units[unit.kind]) < HURT_BELOW).length));
    put(this.loitering.size / 5);
    put(this.idleAirDefence(own, situation).length / 5);
    // each zone: our fighting units near, and our support near (a zone taken by air defence or trucks alone shows)
    for (let zone = 0; zone < ZONES; zone += 1) {
      const point = this.zonePoints[zone];
      const near = point ? own.filter((unit) => !this.flies(unit) && distanceM(unit.position, point.center) <= ZONE_NEAR_M) : [];
      const roleOf = (unit: OwnUnit) => kindOfKey(this.context.units, unit.kind);
      put(near.filter((unit) => FIGHTING.has(roleOf(unit))).length / 5);
      put(near.filter((unit) => SUPPORT.has(roleOf(unit))).length / 5);
    }
    // East's army as seen lately against ours, by class (theirs: identified in the last SEEN_FORGET_S)
    for (const threat of THREATS) {
      const theirs = [...this.enemySeen.values()].filter((seen) => seen.threat === threat).length;
      const ours = own.filter((unit) => threatOf(this.context.units, unit.kind) === threat).length;
      put((theirs - ours) / 5);
    }
    // where East's armour is: its tanks seen near each zone in the last ARMOUR_SEEN_S, where each was last seen
    const timeS = look.timeS;
    for (let zone = 0; zone < ZONES; zone += 1) {
      const point = this.zonePoints[zone];
      const armour = point
        ? [...this.enemySeen.values()].filter((seen) => seen.threat === "tank" && timeS - seen.lastS <= ARMOUR_SEEN_S && distanceM(seen.at, point.center) <= ARMOUR_NEAR_M).length
        : 0;
      put(armour / 5);
    }
    // #945: the army it plays
    for (const army of ARMIES) put(networkArmy(this.context.me.faction) === army ? 1 : 0);
    // #945: the map's zones held, ours and East's (shares of all of them: more than half wins)
    const zones = Math.max(1, situation.objectives.length);
    put(situation.objectives.filter((objective) => objective.owner === "us").length / zones);
    put(situation.objectives.filter((objective) => objective.owner === "them").length / zones);
    put(this.links?.team[0] ?? 0);
    put(this.links?.team[1] ?? 0);
  }

  /** The nearest friend (not aboard) that's hurt or short of ammunition: a supply truck's work. */
  private hurtFriend(unit: OwnUnit, own: OwnUnit[]): OwnUnit | null {
    let best: OwnUnit | null = null;
    let bestM = Infinity;
    for (const friend of own) {
      // (a jet isn't served: it lands nowhere)
      if (friend.id === unit.id || friend.hold || this.context.units[friend.kind]?.category === "air" || kindOfKey(this.context.units, friend.kind) === "supply") continue;
      const needs = strengthOf(friend, this.context.units[friend.kind]) < HURT_BELOW || (this.ammo.get(friend.id) ?? 1) < SHORT_BELOW;
      const metres = distanceM(friend.position, unit.position);
      if (needs && metres < bestM) {
        best = friend;
        bestM = metres;
      }
    }
    return best;
  }

  /** The nearest supply truck of ours within `within` metres. */
  private nearestTruck(unit: OwnUnit, own: OwnUnit[], within: number): OwnUnit | null {
    return nearestOf(
      own.filter((friend) => friend.id !== unit.id && kindOfKey(this.context.units, friend.kind) === "supply"),
      unit.position,
      within,
    );
  }

  private flies(unit: OwnUnit): boolean {
    const category = this.context.units[unit.kind]?.category;
    return category === "hel" || category === "air";
  }

  /**
   * #930: the nearest enemy ground unit its side has identified (metres; Infinity: none), and whether one has this unit
   * within its own reach against it (a squad's reach against squads, a vehicle's against vehicles: `groundReachM`).
   * Enemies that fly don't count, and a unit of ours that flies is in no ground unit's reach here (air defence's matter).
   */
  private groundThreat(unit: OwnUnit, situation: Situation): { nearestM: number; exposed: boolean } {
    const info = this.context.units[unit.kind];
    const flies = fliesInfo(info);
    const target = info?.squadSize ? "infantry" : "vehicle";
    let nearestM = Infinity;
    let exposed = false;
    for (const enemy of situation.enemies) {
      const enemyInfo = this.context.units[enemy.kind];
      if (fliesInfo(enemyInfo)) continue;
      const metres = distanceM(enemy.at, unit.position);
      if (metres < nearestM) nearestM = metres;
      if (!flies && !exposed && metres <= reachAgainst(enemyInfo, target)) exposed = true;
    }
    return { nearestM, exposed };
  }

  /**
   * #930: where the enemy a unit was last told to attack stands, when its side has it identified (now, or at the last
   * look: the round may have finished it) within the unit's reach; null: no such order or target.
   */
  private attackedInReach(unit: OwnUnit, memory: UnitMemory, situation: Situation): readonly number[] | null {
    if (!memory.key?.startsWith("attack:")) return null;
    const id = Number(memory.key.slice("attack:".length));
    const at = situation.enemies.find((enemy) => enemy.id === id)?.at ?? this.enemyBefore.get(id);
    const reach = this.context.units[unit.kind]?.rangeM ?? 0;
    return at && distanceM(at, unit.position) <= reach ? at : null;
  }

  /** Each unit's network: what it'd do, as orders (only what changes, the most urgent first, at most `budget`). */
  private unitOrders(look: SeatLook, situation: Situation, budget: number): CommanderOrder[] {
    const own = this.mine(look.view);
    const passengers = new Map<number, number>();
    for (const unit of own) if (unit.hold && unit.hold.phase !== "entering") passengers.set(unit.hold.host.id, (passengers.get(unit.hold.host.id) ?? 0) + 1);
    const carriers = own.filter((unit) => (this.context.units[unit.kind]?.seats ?? 0) > 0 && !passengers.has(unit.id));
    const wishes: Wish[] = [];
    // orders many units share (one order for all of them)
    const wish = (key: string, unit: number, order: CommanderOrder, rank: number, undo?: () => void) => {
      const same = wishes.find((each) => each.key === key);
      if (same && "units" in same.order) {
        same.units.push(unit);
        (same.order as { units: number[] }).units.push(unit);
        const before = same.undo;
        same.undo = () => {
          before?.();
          undo?.();
        };
        return;
      }
      wishes.push({ key, units: [unit], order, rank, undo });
    };

    // #945: the enemy missiles that can hit what flies low, in flight this look (an expert reads them; found once)
    let missiles: [number, number][] | undefined;
    for (const unit of own) {
      const memory = this.units.get(unit.id);
      // a unit resold drives home: no more orders for it
      if (!memory || this.refunded.has(unit.id)) continue;
      const params = this.options.brains[KINDS.indexOf(memory.kind)];
      const script = this.options.script ?? (this.options.scriptedUnits?.kinds.includes(memory.kind) ? this.options.scriptedUnits.script : undefined);
      const expert = this.options.experts?.find((each) => each.kinds.includes(memory.kind));
      if (!params && !script && !expert) continue;
      const aboard = !!unit.hold;
      // a squad aboard goes where its carrier goes
      if (aboard && memory.kind === "infantry") continue;
      const info = this.context.units[unit.kind];
      const goal = this.goalOf(unit.id, memory.kind);
      const nearest = this.unitFeatures(look, situation, unit, memory, goal, own, carriers, this.unitInput);
      // #945: an expert that leaves this unit to its network this look (a rule set's "otherwise: its network")
      let expertDecided = false;
      if (expert) {
        missiles ??= airMissilesInFlight(look.raw, new Set(this.context.airMissiles ?? []));
        expertDecided = expert.decide({ timeS: look.timeS, unitId: unit.id, input: this.unitInput, missileNear: missilesNear(missiles, unit.position) }, this.unitOutput) !== false;
      }
      if (expert && expertDecided) {
        this.unitOutput.fill(0, -LINK_OUTPUTS.length);
        // #945: sent back to be recycled (a rule's "send back & recycle"): Armata's refund, as the commander's resell
        // is (not a passenger, nor a carrier with a squad aboard or climbing in: it would take it home)
        const boarding = own.some((other) => other.hold?.host.id === unit.id);
        const tried = this.recycleTried.get(unit.id);
        if (expert.recycle?.(unit.id) && !aboard && !boarding && (tried === undefined || look.timeS - tried >= RECYCLE_AGAIN_S)) {
          // (a refund refused is tried again RECYCLE_AGAIN_S later: meanwhile it falls back, as its rule's output says)
          this.recycleTried.set(unit.id, look.timeS);
          this.refunded.add(unit.id);
          const triedBefore = tried;
          this.resold[memory.kind] += 1;
          this.decisions.set(unit.id, { input: Array.from(this.unitInput), output: Array.from(this.unitOutput), intent: "back" });
          wish("refund", unit.id, { kind: "refund", units: [unit.id] }, RANK.resell, () => {
            // not sent (the look's orders ran out): asked again next look, as if never tried
            this.refunded.delete(unit.id);
            this.resold[memory.kind] -= 1;
            if (triedBefore === undefined) this.recycleTried.delete(unit.id);
            else this.recycleTried.set(unit.id, triedBefore);
          });
          continue;
        }
      } else if (script) script.unit(memory.kind, this.unitInput, this.unitOutput);
      else if (params) {
        this.links?.read(unit.id, this.unitInput);
        forward(params, this.options.hidden, this.unitInput, this.scratch, this.unitOutput);
        if (this.links && !aboard) {
          const allowed = this.options.filterRequests === false ? undefined : this.requestsFor(unit, situation, own);
          this.links.send(unit.id, memory.kind, unit.position, this.unitOutput, allowed);
        }
      } else {
        // (left to a network it hasn't: to its zone)
        this.unitOutput.fill(-1);
        this.unitOutput[UNIT_OUTPUTS.indexOf("go")] = 1;
      }
      if (!expertDecided && (script || !params)) this.unitOutput.fill(0, -LINK_OUTPUTS.length);
      const stance = this.stanceOf(memory.kind);
      const out = this.unitOutput;
      const decision: { input: number[]; output: number[]; intent: UnitChoice } = { input: Array.from(this.unitInput), output: Array.from(out), intent: intentOf(out) };
      this.decisions.set(unit.id, decision);

      // fire discipline by the stance
      const policy = stance < HOLD_FIRE_BELOW ? "return_fire_only" : "fire_at_will";
      if ((unit.engagement ?? "fire_at_will") !== policy) wish(`engagement:${policy}`, unit.id, { kind: "set_engagement", units: [unit.id], policy }, RANK.engagement);

      // smoke
      if (out[SMOKE_OUT]! > 0.5 && (unit.smoke ?? 0) > 0 && look.timeS - memory.smokeS >= SMOKE_EVERY_S) {
        const before = memory.smokeS;
        memory.smokeS = look.timeS;
        wish("smoke", unit.id, { kind: "pop_smoke", units: [unit.id] }, RANK.smoke, () => (memory.smokeS = before));
      }

      // riding: a squad boards a carrier with room near it; a carrier lets its squad off
      const seat = memory.kind === "infantry" ? nearestOf(carriers, unit.position, SEAT_M) : null;
      if (seat && out[RIDE_OUT]! > 0.5) {
        decision.intent = "ride";
        this.send(wishes, memory, look.timeS, `board:${seat.id}`, unit.id, { kind: "board", units: [unit.id], carrier: seat.id }, RANK.ride);
        continue;
      }
      // a carrier lets its squad off when its network says so, at its zone, or with an enemy near (as lite's own carriers did)
      const dropHere = nearest !== null && distanceM(nearest.at, unit.position) <= UNLOAD_ENEMY_M;
      if (passengers.has(unit.id) && (out[RIDE_OUT]! < -0.5 || distanceM(unit.position, goal) <= UNLOAD_AT_M || dropHere)) {
        decision.intent = "ride";
        this.send(wishes, memory, look.timeS, "unload", unit.id, { kind: "unload", units: [unit.id], goal: null }, RANK.ride);
        continue;
      }

      // repaired, when its network asks and it needs it: to the nearest supply truck (within its reach: it stays there)
      const needsService = strengthOf(unit, info) < HURT_BELOW || (this.ammo.get(unit.id) ?? 1) < SHORT_BELOW;
      // (a jet isn't: it lands nowhere)
      if (out[REPAIR_OUT]! > 0.5 && needsService && memory.kind !== "supply" && memory.kind !== "aircraft") {
        const truck = this.nearestTruck(unit, own, REPAIR_M);
        if (truck) {
          decision.intent = "repair";
          if (distanceM(truck.position, unit.position) > SERVICE_M * 0.6) {
            // a set-up unit packs up first
            if (info?.deploys && memory.deployed) {
              memory.deployed = false;
              wish("undeploy", unit.id, { kind: "set_deployment", units: [unit.id], deployed: false }, RANK.back, () => (memory.deployed = true));
            }
            const at: Point = [Math.round(truck.position[0]), Math.round(truck.position[1])];
            this.send(wishes, memory, look.timeS, `repair:${truck.id}:${pointKey(at)}`, unit.id, { kind: "move", units: [unit.id], goal: at }, RANK.back, unit, at);
          }
          continue;
        }
      }

      // cover, when its network asks: in it already, it stays; else a squad occupies the nearest house, a vehicle drives
      // into the nearest tree line (within COVER_M)
      if (out[COVER_OUT]! > 0.5 && !AIRBORNE.has(memory.kind)) {
        if (this.inCover(unit)) {
          decision.intent = "cover";
          continue;
        }
        const cover = this.coverFor(unit, memory.kind, COVER_M);
        if (cover) {
          decision.intent = "cover";
          if (cover.building !== null) this.send(wishes, memory, look.timeS, `house:${cover.building}`, unit.id, { kind: "occupy_building", units: [unit.id], building: cover.building }, RANK.back);
          else this.send(wishes, memory, look.timeS, `trees:${pointKey(cover.point)}`, unit.id, { kind: "move", units: [unit.id], goal: cover.point }, RANK.back, unit, cover.point);
          continue;
        }
      }

      const intent: UnitIntent = intentOf(out);
      const deploys = !!info?.deploys;
      const moving = intent !== "hold";
      if (deploys && moving && memory.deployed) {
        memory.deployed = false;
        wish("undeploy", unit.id, { kind: "set_deployment", units: [unit.id], deployed: false }, RANK.go, () => (memory.deployed = true));
      }
      // #945: a howitzer's "engage" fires at the enemy in its reach its network's "aim" outputs weigh highest (Armata's
      // howitzers fire only at a target they're given)
      const aimAt = intent === "engage" && memory.kind === "artillery" ? this.artilleryTargetOf(unit, memory, situation, out) : null;
      switch (intent) {
        case "go":
          this.send(wishes, memory, look.timeS, `go:${stance > ATTACK_MOVE_ABOVE ? "a" : "m"}:${pointKey(goal)}`, unit.id, { kind: stance > ATTACK_MOVE_ABOVE ? "attack_move" : "move", units: [unit.id], goal }, RANK.go, unit, goal);
          break;
        case "engage":
          // a supply truck's "engage": to the nearest friend that needs it (it serves within 50 m once set up)
          if (memory.kind === "supply") {
            const friend = this.hurtFriend(unit, own);
            const at: Point = friend ? [Math.round(friend.position[0]), Math.round(friend.position[1])] : goal;
            if (friend) decision.intent = "serve";
            this.send(wishes, memory, look.timeS, `serve:${pointKey(at)}`, unit.id, { kind: "move", units: [unit.id], goal: at }, RANK.go, unit, at);
          } else if (aimAt !== null) {
            this.send(wishes, memory, look.timeS, `attack:${aimAt}`, unit.id, { kind: "attack", units: [unit.id], target: { kind: "identified", id: aimAt } }, RANK.engage);
          } else if (memory.kind !== "artillery" && nearest && (distanceM(nearest.at, goal) <= (memory.kind === "aircraft" ? AIR_LEASH_M : LEASH_M) || distanceM(nearest.at, unit.position) <= (info?.rangeM ?? 0))) {
            this.send(wishes, memory, look.timeS, `attack:${nearest.id}`, unit.id, { kind: "attack", units: [unit.id], target: { kind: "identified", id: nearest.id } }, RANK.engage);
          } else {
            // on a leash (#733: units chasing East's fast scouts across the map left the zones empty, and East took all
            // three, which ends a match): an enemy far from its spot and out of reach isn't chased; it fights its way there
            this.send(wishes, memory, look.timeS, `go:a:${pointKey(goal)}`, unit.id, { kind: "attack_move", units: [unit.id], goal }, RANK.go, unit, goal);
          }
          break;
        case "back": {
          const to = this.inside(backFrom(this.frame, unit.position, BACK_M));
          const vehicle = memory.kind !== "infantry" && !AIRBORNE.has(memory.kind);
          // a new "back" each time it's asked (it is relative to where the unit stands): at most every few seconds
          this.send(wishes, memory, look.timeS, `back:${Math.floor(look.timeS / 4)}`, unit.id, { kind: "move", units: [unit.id], goal: to, ...(vehicle ? { direction: "reverse" as const } : {}) }, RANK.back);
          break;
        }
        case "hold":
          if (deploys) {
            if (!memory.deployed) {
              memory.deployed = true;
              this.send(wishes, memory, look.timeS, "deploy", unit.id, { kind: "set_deployment", units: [unit.id], deployed: true }, RANK.hold, undefined, undefined, () => (memory.deployed = false));
            }
          } else if (unit.state !== "idle" || memory.key !== "stop") this.send(wishes, memory, look.timeS, "stop", unit.id, { kind: "stop", units: [unit.id] }, RANK.hold);
          break;
      }
    }

    this.enemyBefore = new Map(situation.enemies.map((enemy) => [enemy.id, enemy.at]));
    // the most urgent first, within the game's orders a second; those left wait for the next look
    wishes.sort((a, b) => a.rank - b.rank);
    const sent = wishes.slice(0, Math.max(0, budget));
    for (const each of wishes.slice(sent.length)) each.undo?.();
    return sent.map((each) => each.order);
  }

  /** #945: the enemy a howitzer fires at, as its "aim" outputs weigh them (`aimTarget`), staying on the one it was given. */
  private artilleryTargetOf(unit: OwnUnit, memory: UnitMemory, situation: Situation, out: ArrayLike<number>): number | null {
    const info = this.context.units[unit.kind];
    if (!info?.rangeM) return null;
    const enemies = situation.enemies.map((enemy) => ({ id: enemy.id, at: enemy.at, threat: threatOf(this.context.units, enemy.kind) }));
    const kept = memory.key?.startsWith("attack:") ? Number(memory.key.slice("attack:".length)) : null;
    const weights = [out[AIM_OUT]!, out[AIM_OUT + 1]!, out[AIM_OUT + 2]!, out[AIM_OUT + 3]!] as const;
    return aimTarget(unit.position, { rangeM: info.rangeM, minRangeM: info.minRangeM ?? 0 }, enemies, this.enemyBefore, weights, kept);
  }

  /** A unit's order, unless it was told the same already (and isn't idle short of where it was sent). */
  private send(wishes: Wish[], memory: UnitMemory, timeS: number, key: string, unit: number, order: CommanderOrder, rank: number, own?: OwnUnit, goal?: Point, undo?: () => void): void {
    if (memory.key === key) {
      const stuck = own && goal && own.state === "idle" && distanceM(own.position, goal) > ARRIVED_M && timeS - memory.sentS >= RESEND_S;
      if (!stuck) {
        undo?.();
        return;
      }
    }
    const before = { key: memory.key, sentS: memory.sentS };
    memory.key = key;
    memory.sentS = timeS;
    wishes.push({
      key: `${key}#${unit}`,
      units: [unit],
      order,
      rank,
      undo: () => {
        memory.key = before.key;
        memory.sentS = before.sentS;
        undo?.();
      },
    });
  }

  /** Fills `out` with what `unit` sees now; returns the nearest enemy its side has identified (null: none). */
  private requestsFor(unit: OwnUnit, situation: Situation, own: OwnUnit[]) {
    let air = 0;
    let ground = 0;
    for (const enemy of situation.enemies) {
      if (distanceM(enemy.at, unit.position) > NEAR_ENEMY_M) continue;
      if (enemy.category === "hel" || enemy.category === "air") air++;
      else ground++;
    }
    return allowedRequests({
      air,
      ground,
      hit: this.unitInput[UNIT_FEATURES.indexOf("hit lately")]! > 0,
      allies: own.filter((ally) => ally.id !== unit.id && !ally.hold && distanceM(unit.position, ally.position) <= ZONE_NEAR_M).length,
      nearObjective: situation.objectives.some((zone) => zone.owner !== "us" && distanceM(unit.position, zone.at) <= ZONE_NEAR_M),
    });
  }

  private unitFeatures(
    look: SeatLook,
    situation: Situation,
    unit: OwnUnit,
    memory: UnitMemory,
    goal: Point,
    own: OwnUnit[],
    carriers: OwnUnit[],
    out: Float32Array,
  ): { id: number; at: Point } | null {
    let index = 0;
    const put = (value: number) => {
      out[index] = Number.isFinite(value) ? value : 0;
      index += 1;
    };
    const info = this.context.units[unit.kind];
    const strength = strengthOf(unit, info);
    const hit = Math.max(0, memory.strength - strength);
    memory.strength = strength;
    put(1);
    put(strength);
    put(unit.hold ? 1 : 0);
    // (at most 1: a battle played past the length the networks trained on, #945's home page, reads as its end)
    put(Math.min(1, this.fightingS(look.timeS) / this.options.duration));
    const [goalAcross, goalAhead] = turn(this.frame, goal[0] - unit.position[0], goal[1] - unit.position[1]);
    put(clampKm(goalAcross));
    put(clampKm(goalAhead));
    put(Math.min(FAR_KM, distanceM(unit.position, goal) / 1000));
    put(this.stanceOf(memory.kind));
    let nearest: Situation["enemies"][number] | null = null;
    let nearestM = Infinity;
    let near = 0;
    for (const enemy of situation.enemies) {
      const metres = distanceM(enemy.at, unit.position);
      if (metres < nearestM) {
        nearest = enemy;
        nearestM = metres;
      }
      if (metres <= NEAR_ENEMY_M) near += 1;
    }
    if (nearest) {
      const [across, ahead] = turn(this.frame, nearest.at[0] - unit.position[0], nearest.at[1] - unit.position[1]);
      put(clampKm(across));
      put(clampKm(ahead));
      put(Math.min(FAR_KM, nearestM / 1000));
      put(nearest.category === "hel" || nearest.category === "air" ? 1 : 0);
    } else {
      put(0);
      put(0);
      put(FAR_KM);
      put(0);
    }
    put(near / 5);
    put(situation.contacts.filter((contact) => distanceM(contact.at, unit.position) <= NEAR_ENEMY_M).length / 5);
    put(own.filter((friend) => friend.id !== unit.id && !friend.hold && distanceM(friend.position, unit.position) <= CLOSE_FRIEND_M).length / 5);
    const seat = memory.kind === "infantry" && !unit.hold ? nearestOf(carriers, unit.position, SEAT_M * 3) : null;
    if (seat) {
      const [across, ahead] = turn(this.frame, seat.position[0] - unit.position[0], seat.position[1] - unit.position[1]);
      put(clampKm(across));
      put(clampKm(ahead));
      put(Math.min(FAR_KM, distanceM(seat.position, unit.position) / 1000));
    } else {
      put(0);
      put(0);
      put(FAR_KM);
    }
    const reach = info?.rangeM ?? 0;
    put(nearest && nearestM <= reach ? 1 : 0);
    put(Math.min(1, hit * 5));
    put(unit.suppression && unit.suppression !== "none" ? 1 : 0);
    put(unit.state === "idle" ? 0 : 1);
    put(own.some((other) => other.hold?.host.id === unit.id) ? 1 : 0);
    put((unit.smoke ?? 0) > 0 ? 1 : 0);
    put(this.inCover(unit) ? 1 : 0);
    const cover = this.coverFor(unit, memory.kind, FAR_KM * 1000);
    const towards = (point: readonly number[] | null) => {
      if (!point) {
        put(0);
        put(0);
        put(FAR_KM);
        return;
      }
      const [across, ahead] = turn(this.frame, point[0]! - unit.position[0], point[1]! - unit.position[1]);
      put(clampKm(across));
      put(clampKm(ahead));
      put(Math.min(FAR_KM, distanceM(point, unit.position) / 1000));
    };
    if (cover) {
      const [across, ahead] = turn(this.frame, cover.point[0] - unit.position[0], cover.point[1] - unit.position[1]);
      put(clampKm(across));
      put(clampKm(ahead));
      put(Math.min(FAR_KM, cover.metres / 1000));
    } else {
      put(0);
      put(0);
      put(FAR_KM);
    }
    put(this.ammo.get(unit.id) ?? 1);
    towards(this.hurtFriend(unit, own)?.position ?? null);
    towards(this.nearestTruck(unit, own, FAR_KM * 1000)?.position ?? null);
    // #945: the army it plays
    for (const army of ARMIES) put(networkArmy(this.context.me.faction) === army ? 1 : 0);
    // #930, at the end (kept networks read them with zero weights: they play as before): the nearest enemy ground unit
    // identified (km; the nearest enemy above may be an aircraft), and whether one has it within its own reach
    const threat = this.groundThreat(unit, situation);
    put(Math.min(FAR_KM, threat.nearestM / 1000));
    put(threat.exposed ? 1 : 0);
    out.fill(0, index);
    return nearest ? { id: nearest.id, at: nearest.at } : null;
  }
}

function nearestOf(units: OwnUnit[], at: readonly number[], within: number): OwnUnit | null {
  let best: OwnUnit | null = null;
  let bestM = within;
  for (const unit of units) {
    const metres = distanceM(unit.position, at);
    if (metres <= bestM) {
      best = unit;
      bestM = metres;
    }
  }
  return best;
}
