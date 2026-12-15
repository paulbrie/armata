import type { Briefing } from "@/schemas/armata/briefing";
import type { Point } from "@/schemas/armata/orders";
import type { OwnUnit, PlainView } from "@/schemas/armata/view";
import type { DecisionSnapshot } from "@/schemas/entities/agent";

/**
 * What a commander decides from: the briefing boiled down once per battle (`BattleContext`), and each
 * decision's view boiled down to a compact, side-relative `Situation` (us / them, health in %, metres
 * rounded). Pure: the same input gives the same JSON, which is also what the decisions table keeps as
 * the training input for the tiny nets.
 */

export interface UnitInfo {
  name: string;
  category: string | null;
  roles: string[];
  cost: number | null;
  /** a vehicle's full health (its hull's hp) */
  maxHp: number | null;
  /** soldiers in a full squad */
  squadSize: number | null;
  /** squads it carries */
  seats: number | null;
  /** how far it sees the ground, in metres (the catalog's `sensors.ground_m`; null: not said) */
  sightM: number | null;
  /** its weapons' longest reach and the nearest it can fire at, in metres (null: unarmed or not said) */
  rangeM?: number | null;
  minRangeM?: number | null;
  /** it fires over the hills (artillery): at what others see, from a standstill */
  indirect?: boolean;
  /** it must set up in place to work (`set_deployment`): artillery, some air defence, supply */
  deploys?: boolean;
  /**
   * #930: how far its weapons hit what's on the ground, a squad (`infantry`) and a vehicle, in metres (each weapon's
   * `targets.ground`: a Pantsir's missiles reach 1,500 m but only what flies, its reach here is 0; a squad's from its
   * soldiers'); 0: nothing of it does; null: not said (a squad whose soldiers the briefing doesn't list)
   */
  groundReachM?: { infantry: number; vehicle: number } | null;
}

export interface ShopItem {
  key: string;
  name: string;
  category: string | null;
  cost: number;
  roles: string[];
  seats: number | null;
}

/** A seat in the battle, as the briefing lists it: who, which side, and where its purchases come in. */
export interface PlayerInfo {
  index: number;
  id: string;
  side: string;
  faction: string | null;
  /** "human", "active_ai", … as the briefing says */
  controller: string | null;
  relation: "you" | "ally" | "enemy";
  /** its lane's entry: where its units arrive from (null when the briefing doesn't say) */
  entry: Point | null;
}

export interface BattleContext {
  me: { index: number; id: string; side: string; faction: string | null };
  enemySide: string;
  /** every seat (2v2: you, your ally, two enemies), so a person can point at one ("focus red-2") */
  players: PlayerInfo[];
  tickHz: number;
  mapSize: Point;
  /** where this seat's purchases come in */
  home: Point;
  enemyHome: Point | null;
  objectives: { id: string; center: Point; radius: number; kind: string | null }[];
  /**
   * #945: the weapons whose rounds steer and reach what flies low (Stingers, Iglas, a Pantsir's missiles…): the missiles
   * a helicopter flees (`experts.ts`); absent: none known
   */
  airMissiles?: readonly string[];
  /** what this faction sells, cheapest first */
  shop: ShopItem[];
  units: Record<string, UnitInfo>;
  rules: {
    ordersPerS: number;
    noteMaxBytes: number | null;
    captureS: number | null;
    maxUnits: number | null;
    preparationS: number | null;
    creditsPerMinute: number | null;
  };
}

/** A unit type's reach from its mounts' weapons (#416): the longest, the nearest it can fire at, and whether indirect. */
function weaponsOf(unit: Briefing["rules"]["catalog"][number]["units"][string], weapons: NonNullable<Briefing["rules"]["weapons"]>) {
  const its = (unit.mounts ?? []).flatMap((mount) => mount.weapons).flatMap((id) => (weapons[id] ? [weapons[id]] : []));
  const ranges = its.map((weapon) => weapon.range_m ?? 0).filter((range) => range > 0);
  if (!ranges.length) return { rangeM: null, minRangeM: null, indirect: false };
  const indirect = its.some((weapon) => weapon.trajectory === "indirect");
  const mins = its.filter((weapon) => !indirect || weapon.trajectory === "indirect").map((weapon) => weapon.min_range_m ?? 0);
  return { rangeM: Math.max(...ranges), minRangeM: Math.max(0, ...mins), indirect };
}

type Weapons = NonNullable<Briefing["rules"]["weapons"]>;
type Mounts = { weapons: string[] }[] | undefined;

/** #930: the reach of mounts' weapons against a squad and a vehicle on the ground (`targets.ground`; a weapon that names no targets: its whole reach). */
function groundReachOfMounts(mounts: Mounts, weapons: Weapons): { infantry: number; vehicle: number } {
  const reach = { infantry: 0, vehicle: 0 };
  for (const id of (mounts ?? []).flatMap((mount) => mount.weapons)) {
    const weapon = weapons[id];
    if (!weapon) continue;
    const ground = weapon.targets ? (weapon.targets.ground as { range_m?: unknown; classes?: unknown } | undefined) : { range_m: weapon.range_m };
    if (!ground || typeof ground !== "object") continue;
    const metres = typeof ground.range_m === "number" ? ground.range_m : (weapon.range_m ?? 0);
    const classes = Array.isArray(ground.classes) ? ground.classes : null;
    for (const target of ["infantry", "vehicle"] as const) if (!classes || classes.includes(target)) reach[target] = Math.max(reach[target], metres);
  }
  return reach;
}

/** #930: a unit type's reach against the ground (`UnitInfo.groundReachM`): a squad's is its soldiers' (null: they aren't listed). */
function groundReachOf(unit: Briefing["rules"]["catalog"][number]["units"][string], weapons: Weapons, soldiers: Briefing["rules"]["catalog"][number]["soldiers"]): UnitInfo["groundReachM"] {
  const slots = unit.body?.squad?.slots;
  if (!slots?.length) return groundReachOfMounts(unit.mounts, weapons);
  const members = slots.map((slot) => soldiers?.[slot]);
  if (members.some((member) => !member)) return null;
  const each = members.map((member) => groundReachOfMounts(member!.mounts, weapons));
  return { infantry: Math.max(...each.map((reach) => reach.infantry)), vehicle: Math.max(...each.map((reach) => reach.vehicle)) };
}

export function buildBattleContext(briefing: Briefing): BattleContext {
  const player = briefing.players[briefing.you];
  if (!player) throw new Error(`briefing.you (${briefing.you}) is not a player`);
  const faction = player.faction ?? null;

  const units: Record<string, UnitInfo> = {};
  const shop: ShopItem[] = [];
  for (const document of briefing.rules.catalog) {
    for (const [key, unit] of Object.entries(document.units)) {
      const info: UnitInfo = {
        name: unit.name,
        category: unit.roster?.category ?? null,
        roles: unit.roles,
        cost: unit.cost ?? null,
        maxHp: unit.body?.hull?.hp ?? null,
        squadSize: unit.body?.squad?.slots.length ?? null,
        seats: unit.capabilities?.carriage?.seats ?? null,
        sightM: unit.sensors?.ground_m ?? null,
        ...weaponsOf(unit, briefing.rules.weapons ?? {}),
        deploys: unit.capabilities?.deploy !== undefined,
        groundReachM: groundReachOf(unit, briefing.rules.weapons ?? {}, document.soldiers),
      };
      units[key] = info;
      const buyable = unit.cost !== undefined && !unit.planned && faction !== null && unit.roster?.factions.includes(faction);
      if (buyable) {
        shop.push({ key, name: info.name, category: info.category, cost: unit.cost!, roles: info.roles, seats: info.seats });
      }
    }
  }
  shop.sort((a, b) => a.cost - b.cost || a.key.localeCompare(b.key));

  // lanes are in sites.entries order: this seat's lane is the entry its purchases use
  const entries = briefing.sites.entries;
  const lane = briefing.lanes.findIndex((entry) => entry.holder === player.id);
  const home = (lane >= 0 ? entries[lane] : undefined) ?? entries.find((entry) => entry.side === player.side) ?? entries[0];
  const enemy = entries.find((entry) => entry.side !== player.side) ?? null;
  const enemySide = enemy?.side ?? briefing.players.find((other) => other.side !== player.side)?.side ?? "enemy";
  const players = briefing.players.map((seat, index): PlayerInfo => {
    const entry = entries[briefing.lanes.findIndex((laneEntry) => laneEntry.holder === seat.id)];
    return {
      index,
      id: seat.id,
      side: seat.side,
      faction: seat.faction ?? null,
      controller: seat.controller ?? null,
      relation: index === briefing.you ? "you" : seat.side === player.side ? "ally" : "enemy",
      entry: entry ? round2(entry.center) : null,
    };
  });

  return {
    me: { index: briefing.you, id: player.id, side: player.side, faction },
    enemySide,
    players,
    tickHz: briefing.rules.tick_hz,
    mapSize: briefing.map.size,
    home: home ? round2(home.center) : [0, 0],
    enemyHome: enemy ? round2(enemy.center) : null,
    objectives: briefing.sites.objectives.map((objective) => ({
      id: objective.id,
      center: round2(objective.center),
      radius: objective.radius_m ?? 0,
      kind: objective.kind ?? null,
    })),
    shop,
    units,
    airMissiles: Object.entries(briefing.rules.weapons ?? {})
      .filter(([, weapon]) => weapon.turn_deg_s != null && weapon.targets !== undefined && "low_air" in weapon.targets)
      .map(([id]) => id)
      .sort(),
    rules: {
      ordersPerS: briefing.rules.commands?.orders_per_s ?? 5,
      noteMaxBytes: briefing.rules.commands?.note_max_bytes ?? null,
      captureS: briefing.match_rules.capture_s ?? null,
      maxUnits: briefing.match_rules.max_units ?? null,
      preparationS: briefing.match_rules.preparation_s ?? null,
      creditsPerMinute: briefing.match_rules.credits_per_minute ?? null,
    },
  };
}

// --- the situation -------------------------------------------------------------------------------

export type Holder = "us" | "them" | null;

export interface OwnSummary {
  id: number;
  kind: string;
  name: string;
  category: string | null;
  at: Point;
  /** 0–100: a vehicle's hull, a squad's average soldier */
  health: number;
  /** living soldiers, "6/8" (squads only) */
  soldiers?: string;
  state: string;
  /** its current order, e.g. "move → [980, 760]" (absent when it has none) */
  order?: string;
  /** "entering building 147", "inside carrier 2" */
  inside?: string;
  suppression?: string;
  smoke?: number;
  holdingFire?: true;
}

export interface EnemySummary {
  id: number;
  kind: string;
  name: string;
  category: string | null;
  cost: number | null;
  at: Point;
  inBuilding?: true;
  damaged?: true;
}

export interface ContactSummary {
  id: number;
  at: Point;
  radius: number;
  kind: string | null;
  source: string | null;
  ageS: number | null;
}

export interface ObjectiveSummary {
  id: string;
  at: Point;
  owner: Holder;
  capturing: Holder;
  /** 0–1 */
  progress: number;
  contested: boolean;
  /** metres from our entry */
  fromHome: number;
}

export interface Situation {
  tick: number;
  timeS: number;
  phase: string;
  preparationRemainingS: number | null;
  scores: { us: number; them: number } | null;
  result: "won" | "lost" | "draw" | null;
  wallet: {
    credits: number;
    incomePerMinute: number | null;
    units: number | null;
    cap: number | null;
    pending: { id: number; kind: string; to: Point | null }[];
  } | null;
  /** a narrowed shop (an authored scenario's): what may be bought, with the carrier a squad rides */
  offered: { kind: string; carrier: string | null }[] | null;
  objectives: ObjectiveSummary[];
  own: OwnSummary[];
  enemies: EnemySummary[];
  contacts: ContactSummary[];
  /** our allies' notes to the side (not our own) */
  notes: string[];
}

const round = (value: number) => Math.round(value);
const round2 = (point: readonly number[]): Point => [round(point[0] ?? 0), round(point[1] ?? 0)];
export const distance = (a: readonly number[], b: readonly number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);

function holder(context: BattleContext, side: string | null | undefined): Holder {
  if (!side) return null;
  return side === context.me.side ? "us" : "them";
}

function describeSteps(unit: OwnUnit): string | undefined {
  const step = unit.steps[0];
  if (!step) return undefined;
  const kind = step.kind === "move" && step.attackMove ? "attack_move" : step.kind;
  const more = unit.steps.length > 1 ? ` (+${unit.steps.length - 1} queued)` : "";
  return step.point ? `${kind} → [${round2(step.point).join(", ")}]${more}` : `${kind}${more}`;
}

function summarizeOwn(context: BattleContext, unit: OwnUnit): OwnSummary {
  const info = context.units[unit.kind];
  const squad = unit.memberHp.length > 0 && unit.hp === 0;
  const health = squad
    ? unit.memberHp.reduce((sum, hp) => sum + hp, 0) / unit.memberHp.length
    : info?.maxHp
      ? (100 * unit.hp) / info.maxHp
      : unit.hp;
  const summary: OwnSummary = {
    id: unit.id,
    kind: unit.kind,
    name: info?.name ?? unit.kind,
    category: info?.category ?? null,
    at: round2(unit.position),
    health: Math.max(0, Math.min(100, round(health))),
    state: unit.state,
  };
  if (squad) summary.soldiers = `${unit.memberHp.length}/${info?.squadSize ?? unit.memberHp.length}`;
  const order = describeSteps(unit);
  if (order) summary.order = order;
  if (unit.hold) summary.inside = `${unit.hold.phase} ${unit.hold.host.kind} ${unit.hold.host.id}`;
  if (unit.suppression && unit.suppression !== "none") summary.suppression = unit.suppression;
  if (unit.smoke != null && unit.smoke > 0) summary.smoke = unit.smoke;
  if (unit.engagement === "return_fire_only") summary.holdingFire = true;
  return summary;
}

export function buildSituation(context: BattleContext, view: PlainView): Situation {
  const skirmish = view.skirmish ?? null;
  const me = skirmish?.players.find((player) => player.index === context.me.index) ?? null;
  const [blue, red] = skirmish?.scores ?? [0, 0];
  const usBlue = context.me.side === "blue";
  const result = skirmish?.result ?? null;

  return {
    tick: view.tick,
    timeS: Math.round((10 * view.tick) / context.tickHz) / 10,
    phase: skirmish?.phase ?? "unknown",
    preparationRemainingS:
      skirmish?.phase === "preparation" && skirmish.preparationRemainingS !== undefined
        ? round(skirmish.preparationRemainingS)
        : null,
    scores: skirmish?.scores ? { us: round(usBlue ? blue : red), them: round(usBlue ? red : blue) } : null,
    result: result === null ? null : result === "draw" ? "draw" : result === context.me.side ? "won" : "lost",
    wallet: me
      ? {
          credits: round(me.credits),
          incomePerMinute: me.incomePerMinute === undefined ? null : round(me.incomePerMinute),
          units: me.unitCount ?? null,
          cap: me.cap ?? null,
          pending: me.pending.map((purchase) => ({
            id: purchase.id,
            kind: purchase.kind,
            to: purchase.destination ? round2(purchase.destination) : null,
          })),
        }
      : null,
    offered: me?.offered ? me.offered.map((offer) => ({ kind: offer.kind, carrier: offer.carrier ?? null })) : null,
    objectives: (skirmish?.objectives ?? []).map((objective) => ({
      id: objective.id,
      at: round2(objective.center),
      owner: holder(context, objective.owner),
      capturing: holder(context, objective.capturing),
      progress: Math.round(100 * (objective.captureProgress ?? 0)) / 100,
      contested: objective.contested ?? false,
      fromHome: round(distance(objective.center, context.home)),
    })),
    own: view.own
      .filter((unit) => unit.owner === null || unit.owner === context.me.index)
      .map((unit) => summarizeOwn(context, unit))
      .sort((a, b) => a.id - b.id),
    enemies: view.identified
      .map((enemy): EnemySummary => {
        const info = context.units[enemy.kind];
        const summary: EnemySummary = {
          id: enemy.id,
          kind: enemy.kind,
          name: info?.name ?? enemy.kind,
          category: info?.category ?? null,
          cost: enemy.cost ?? info?.cost ?? null,
          at: round2(enemy.position),
        };
        if (enemy.building != null) summary.inBuilding = true;
        if (enemy.smoking) summary.damaged = true;
        return summary;
      })
      .sort((a, b) => a.id - b.id),
    contacts: view.contacts
      .map((contact) => ({
        id: contact.id,
        at: round2(contact.center),
        radius: round(contact.radius),
        kind: contact.kind ?? null,
        source: contact.source ?? null,
        ageS: contact.evidenceTick === undefined ? null : round((view.tick - contact.evidenceTick) / context.tickHz),
      }))
      .sort((a, b) => a.id - b.id),
    notes: view.notes.filter((note) => note.player !== context.me.index && note.text.trim()).map((note) => note.text),
  };
}

/** The few numbers the decision feed shows beside each decision. */
export function snapshotOf(situation: Situation): DecisionSnapshot {
  const held = (who: Holder) => situation.objectives.filter((objective) => objective.owner === who).length;
  return {
    phase: situation.phase,
    timeS: situation.timeS,
    credits: situation.wallet?.credits ?? null,
    ownUnits: situation.own.length,
    pending: situation.wallet?.pending.length ?? 0,
    enemies: situation.enemies.length,
    contacts: situation.contacts.length,
    objectives: { us: held("us"), them: held("them"), neutral: held(null) },
    scores: situation.scores,
  };
}
