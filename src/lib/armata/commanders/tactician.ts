import { z } from "zod";
import type { CommanderDecision, CommanderOrder, Point } from "@/schemas/armata/orders";
import type { Commander, DecisionInput } from "@/lib/armata/commanders/types";
import { apportion } from "@/lib/armata/tnn/policy";
import { distance, type BattleContext, type ObjectiveSummary, type OwnSummary, type ShopItem, type Situation, type UnitInfo } from "@/lib/armata/situation";

/**
 * The scripted commander (#468): rules, no model, written to beat the built-in AI at hard. Pure (the lab's game
 * worker plays it too: bridge `exam … --playbook '{"commander":"tactician",…}'`).
 *
 * What the lab found at hard (#416, knowledge/tnn.md): a side holding every objective with no enemy in any wins at
 * once, so speed and coverage win (a unit on each objective nobody holds, the rest where the enemies are); the best
 * tank and the attack helicopter are what kill red's T-14s; artillery hardly kills. On top of that, the rules:
 *
 * - **Coverage**: one unit for each objective we don't hold, the rest by where the enemies are (and an objective of
 *   ours being taken), each unit kept where it was sent while it's wanted there.
 * - **Spacing**: each unit on its own spot at its objective (a centre and two rings, 24 m or more apart, inside the
 *   50 m circle), never one stack a salvo can catch.
 * - **A counter-mix**: what is bought follows what has been seen: air defence against aircraft and helicopters,
 *   tanks, attack helicopters (unless their air defence is about) and ATGM carriers against armour, autocannon IFVs
 *   with a squad aboard against infantry and light vehicles.
 * - **Infantry rides**: a squad is bought aboard a carrier (an IFV, or a helicopter to fly it to an objective far off)
 *   and unloaded on its objective; an empty helicopter goes home for part of its price.
 * - **Focus fire** on the most dangerous enemy in reach (tanks first; air defence when we fly).
 * - **Smoke** when a vehicle is hit with enemies about; **helicopters stand off** where their air defence is seen.
 * - Optional: **odds** (an objective they hold is attacked only with enough), **salvage** (a wrecked dear vehicle goes
 *   home for part of its price).
 */

export type UnitClass =
  | "tank"
  | "ifv"
  | "apc"
  | "hunter"
  | "runner"
  | "scout"
  | "aa"
  | "shield"
  | "attack_heli"
  | "lift"
  | "jet"
  | "arty"
  | "supply"
  | "rifles"
  | "at_team"
  | "aa_team"
  | "foot_scout";

/** What a unit type is for, from its catalog entry alone (faction-free). */
export function classOf(info: UnitInfo | undefined): UnitClass | null {
  if (!info) return null;
  const has = (role: string) => info.roles.includes(role);
  if (info.indirect) return "arty";
  if (has("logistics")) return "supply";
  if (info.category === "air") return "jet";
  if (info.category === "hel") {
    if ((info.seats ?? 0) > 0) return "lift";
    return (info.rangeM ?? 0) >= 600 && (info.maxHp ?? 0) >= 100 ? "attack_heli" : "scout";
  }
  if (info.maxHp === null) {
    if (has("air_defense")) return "aa_team";
    if (has("at")) return "at_team";
    if (has("recon")) return "foot_scout";
    return "rifles";
  }
  if (has("air_defense")) return info.deploys ? "shield" : "aa";
  if (has("mbt") || has("light_tank")) return "tank";
  if ((info.maxHp ?? 0) <= 50) return "runner";
  if (has("recon")) return "scout";
  if ((info.seats ?? 0) > 0) return (info.rangeM ?? 0) >= 650 ? "ifv" : "apc";
  if ((info.rangeM ?? 0) >= 900) return "hunter";
  return "apc";
}

const AIR: UnitClass[] = ["jet", "attack_heli", "lift"];
const ARMOUR: UnitClass[] = ["tank", "hunter"];
const LIGHT: UnitClass[] = ["ifv", "apc", "runner", "scout", "rifles", "at_team", "foot_scout"];
const AIR_DEFENCE: UnitClass[] = ["aa", "shield", "aa_team"];
/** what the mix buys (by class); the others never are */
const BUYS = ["tank", "runner", "aa", "attack_heli", "ifv", "hunter"] as const;
type BuyClass = (typeof BUYS)[number];

export const TacticsSchema = z.object({
  commander: z.literal("tactician").optional(),
  name: z.string().max(40).default("tactician"),
  /**
   * bought first, in order: a class ("tank", "attack_heli", "runner", "aa", "ifv", "hunter"), "squad@lift" (a squad
   * flown to the farthest objective we don't hold) or "squad@ifv" (a squad aboard an IFV), or a unit name's start
   */
  opening: z.array(z.string()).default(["tank", "tank"]),
  /** the mix's base shares by class (adapted to what is seen: `adapt`) */
  mix: z
    .object({
      tank: z.number().min(0).default(3),
      runner: z.number().min(0).default(1),
      aa: z.number().min(0).default(1),
      attack_heli: z.number().min(0).default(1),
      ifv: z.number().min(0).default(0),
      hunter: z.number().min(0).default(0),
    })
    .default({ tank: 3, runner: 1, aa: 1, attack_heli: 1, ifv: 0, hunter: 0 }),
  /** at most so many alive or on the way, by class */
  max: z
    .object({
      tank: z.number().int().min(0).default(30),
      runner: z.number().int().min(0).default(3),
      aa: z.number().int().min(0).default(2),
      attack_heli: z.number().int().min(0).default(2),
      ifv: z.number().int().min(0).default(6),
      hunter: z.number().int().min(0).default(3),
    })
    .default({ tank: 30, runner: 3, aa: 2, attack_heli: 2, ifv: 6, hunter: 3 }),
  /** how much what is seen moves the mix (0: the base mix all battle) */
  adapt: z.number().min(0).default(1),
  /** IFVs (and APCs) are bought with a squad aboard when credits allow */
  carry: z.boolean().default(true),
  /** an empty transport helicopter goes home for part of its price */
  refundLift: z.boolean().default(true),
  /**
   * spacing at an objective: each unit on a spot of its own (false: all onto its centre). Off by default, as focus
   * fire and smoke: the three off won 52 of 58 hard games, all on 49, and sooner (#468, knowledge/tnn.md)
   */
  spread: z.boolean().default(false),
  /** focus fire on the most dangerous enemy in reach */
  focus: z.boolean().default(false),
  /** smoke when a vehicle is hit with enemies about */
  smoke: z.boolean().default(false),
  /** helicopters stop this far short of an objective where their air defence is seen (0: never) */
  standoff: z.number().min(0).default(450),
  /** an objective they hold is gone for only with our value there at least `odds` × theirs about it (0: always) */
  odds: z.number().min(0).default(0),
  /** a dear vehicle (300+) below this health goes home for part of its price (0: never) */
  salvage: z.number().min(0).max(100).default(0),
  /**
   * anti-tank teams kept on an objective of ours (the one nearest our entry): while one stands in it, red can't win by
   * holding all three at once (0: none)
   */
  anchor: z.number().int().min(0).max(6).default(0),
  /** the pull of an objective we don't hold, beside its enemies' value / 200 */
  open: z.number().min(0).default(2),
  /** within so many metres of an objective an enemy counts for it */
  threat: z.number().min(100).default(700),
  /** wait for the unit the mix wants rather than buy something else */
  save: z.boolean().default(true),
});
export type Tactics = z.output<typeof TacticsSchema>;

const round = (point: readonly number[]): Point => [Math.round(point[0]!), Math.round(point[1]!)];

/** A spot `back` metres from `from` toward `to` (away from it when negative), kept on the map. */
export function toward(from: Point, to: Point, back: number, size: Point): Point {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const length = Math.hypot(dx, dy) || 1;
  const step = back >= 0 ? Math.min(back, length) : back;
  return round([
    Math.max(20, Math.min(size[0] - 20, from[0] + (dx / length) * step)),
    Math.max(20, Math.min(size[1] - 20, from[1] + (dy / length) * step)),
  ]);
}

/**
 * The spots at an objective (#468: spacing), slot 0 first: its centre, then 6 at 28 m, then 6 at 44 m between them
 * (24 m or more apart; the circle is 50 m). The first ring starts toward the enemy.
 */
export function slotAt(center: Point, slot: number, facing: number): Point {
  const index = slot % 13;
  if (index === 0) return round(center);
  const ring = index <= 6 ? 0 : 1;
  const radius = ring === 0 ? 28 : 44;
  const angle = facing + ((index - 1 - ring * 6) * Math.PI) / 3 + (ring * Math.PI) / 6;
  return round([center[0] + radius * Math.cos(angle), center[1] + radius * Math.sin(angle)]);
}

/** The carrier a unit rides in ("inside carrier 12" → 12), if it does. */
export function carrierOf(unit: OwnSummary): number | null {
  const match = unit.inside ? /\bcarrier (\d+)$/.exec(unit.inside) : null;
  return match ? Number(match[1]) : null;
}

interface Seen {
  cls: UnitClass | null;
  value: number;
  at: Point;
  lastS: number;
}

/** What the commander keeps between decisions. */
interface Memory {
  lastTick: number;
  opened: number;
  /** enemies seen, by id: forgotten after SEEN_FOR_S unseen */
  seen: Map<number, Seen>;
  /** the objective each unit was given, and its spot there */
  assigned: Map<number, { objective: string; slot: number }>;
  /** the goal each unit was last sent to ("x,y") */
  goals: Map<number, string>;
  /** the enemy each unit was told to fire at */
  focus: Map<number, number>;
  /** each unit's health at the last decision */
  health: Map<number, number>;
  /** when each unit last popped smoke */
  smoked: Map<number, number>;
  /** carriers that have carried a squad (to send home once empty) */
  carried: Set<number>;
  /** carriers told to unload */
  unloading: Set<number>;
  /** units sent home for a refund */
  refunded: Set<number>;
  /** the objective each transport helicopter flies its squad to */
  liftTo: Map<number, string>;
}

const SEEN_FOR_S = 90;

const newMemory = (): Memory => ({
  lastTick: -1,
  opened: 0,
  seen: new Map(),
  assigned: new Map(),
  goals: new Map(),
  focus: new Map(),
  health: new Map(),
  smoked: new Map(),
  carried: new Set(),
  unloading: new Set(),
  refunded: new Set(),
  liftTo: new Map(),
});

export class TacticianCommander implements Commander {
  readonly kind = "scripted" as const;
  readonly model: string | null;
  private readonly tactics: Tactics;
  private memory = newMemory();

  constructor(settings: unknown = {}) {
    this.tactics = TacticsSchema.parse(settings);
    this.model = this.tactics.name === "tactician" ? null : `tactician ${this.tactics.name}`;
  }

  async decide({ context, situation, instructions }: DecisionInput): Promise<CommanderDecision> {
    const decision = this.play(context, situation);
    // rules can't read: say so, rather than leave the person waiting for an answer
    if (instructions.some((instruction) => instruction.fresh)) decision.reply = SCRIPTED_REPLY;
    return decision;
  }

  /** One decision (pure but for the commander's memory). */
  play(context: BattleContext, situation: Situation): CommanderDecision {
    const t = this.tactics;
    if (situation.tick < this.memory.lastTick) this.memory = newMemory();
    const memory = this.memory;
    memory.lastTick = situation.tick;
    const orders: CommanderOrder[] = [];
    const brief: string[] = [];
    if (situation.result || situation.phase === "finished") {
      return { plan: "The battle is over.", rationale: "Nothing left to order.", explanation: "", orders, reply: "" };
    }
    const info = (kind: string) => context.units[kind];
    const classOfKind = (kind: string) => classOf(info(kind));

    // --- what has been seen ---
    for (const enemy of situation.enemies) {
      const cls = classOfKind(enemy.kind);
      memory.seen.set(enemy.id, { cls, value: (enemy.cost ?? info(enemy.kind)?.cost ?? 150) * (enemy.damaged ? 0.6 : 1), at: enemy.at, lastS: situation.timeS });
    }
    for (const [id, seen] of memory.seen) if (situation.timeS - seen.lastS > SEEN_FOR_S) memory.seen.delete(id);
    const seenValue = (classes: UnitClass[]) => [...memory.seen.values()].filter((seen) => seen.cls && classes.includes(seen.cls)).reduce((sum, seen) => sum + seen.value, 0);
    const enemy = { air: seenValue(AIR), armour: seenValue(ARMOUR), light: seenValue(LIGHT), airDefence: seenValue(AIR_DEFENCE) };

    const objectives = [...situation.objectives].sort((a, b) => a.fromHome - b.fromHome || a.id.localeCompare(b.id));
    const enemyHome = context.enemyHome ?? (objectives.length ? toward(context.home, objectives.at(-1)!.at, -1, context.mapSize) : context.home);
    const facingOf = (objective: ObjectiveSummary) => Math.atan2(enemyHome[1] - objective.at[1], enemyHome[0] - objective.at[0]);
    const threatAt = (at: Point, classes?: UnitClass[]) =>
      situation.enemies
        .filter((other) => distance(other.at, at) <= t.threat)
        .filter((other) => !classes || classes.includes(classOfKind(other.kind) as UnitClass))
        .reduce((sum, other) => sum + (other.cost ?? 150) * (other.damaged ? 0.6 : 1), 0) +
      (classes ? 0 : 60 * situation.contacts.filter((contact) => distance(contact.at, at) <= t.threat).length);

    // --- buying ---
    const wantedObjective = this.mostWanted(objectives, threatAt);
    const destination = wantedObjective?.at ?? context.home;
    const anchorAt = objectives.find((objective) => objective.owner === "us") ?? objectives[0] ?? null;
    if (situation.wallet && situation.phase !== "finished") this.buy(context, situation, enemy, objectives, destination, anchorAt, orders, brief);

    if (situation.phase === "preparation" || !objectives.length) {
      return this.answer(orders, brief, enemy);
    }

    // --- who is where ---
    const own = situation.own;
    const aboard = new Map<number, OwnSummary[]>();
    for (const unit of own) {
      const carrier = carrierOf(unit);
      if (carrier !== null) aboard.set(carrier, [...(aboard.get(carrier) ?? []), unit]);
    }
    for (const id of aboard.keys()) memory.carried.add(id);
    const alive = new Set(own.map((unit) => unit.id));
    for (const map of [memory.assigned, memory.goals, memory.focus, memory.health, memory.smoked] as Map<number, unknown>[])
      for (const id of [...map.keys()]) if (!alive.has(id)) map.delete(id);

    const outside = own.filter((unit) => !unit.inside && !memory.refunded.has(unit.id));
    const send = (unit: OwnSummary, goal: Point, kind: "move" | "attack_move") => {
      // the game takes 30 orders a decision: the rest go next time
      if (orders.length >= 30) return false;
      const key = goal.join(",");
      const idleAway = unit.state === "idle" && !unit.order && distance(unit.at, goal) > 25;
      if (memory.goals.get(unit.id) === key && !idleAway) return false;
      memory.goals.set(unit.id, key);
      memory.focus.delete(unit.id);
      orders.push({ kind, units: [unit.id], goal });
      return true;
    };

    // salvage: a wrecked dear vehicle goes home for part of its price
    if (t.salvage > 0) {
      const wrecks = outside.filter((unit) => info(unit.kind)?.maxHp && unit.health < t.salvage && (info(unit.kind)?.cost ?? 0) >= 300);
      if (wrecks.length) {
        orders.push({ kind: "refund", units: wrecks.map((unit) => unit.id) });
        for (const unit of wrecks) memory.refunded.add(unit.id);
        brief.push(`Salvage: ${wrecks.map((unit) => `${unit.name} ${unit.id} (${unit.health}%)`).join(", ")} sent home for part of the price.`);
      }
    }

    // transport helicopters: fly the squad to the objective, land, unload; home once empty
    const lifts = outside.filter((unit) => classOfKind(unit.kind) === "lift" && !memory.refunded.has(unit.id));
    const liftNotes: string[] = [];
    for (const lift of lifts) {
      const riders = aboard.get(lift.id) ?? [];
      if (!riders.length) {
        if (memory.carried.has(lift.id) && t.refundLift) {
          orders.push({ kind: "refund", units: [lift.id] });
          memory.refunded.add(lift.id);
          liftNotes.push(`${lift.name} ${lift.id} empty, home for a refund`);
        }
        continue;
      }
      if (!memory.liftTo.has(lift.id)) {
        const far = this.farthestOpen(objectives, context.home) ?? wantedObjective;
        if (far) memory.liftTo.set(lift.id, far.id);
      }
      const target = objectives.find((objective) => objective.id === memory.liftTo.get(lift.id));
      if (!target) continue;
      if (distance(lift.at, target.at) <= 120) {
        if (!memory.unloading.has(lift.id)) {
          memory.unloading.add(lift.id);
          orders.push({ kind: "unload", units: [lift.id], goal: target.at });
          liftNotes.push(`${lift.name} ${lift.id} lands its squad on ${target.id}`);
        }
      } else if (send(lift, target.at, "move")) liftNotes.push(`${lift.name} ${lift.id} flies its squad to ${target.id}`);
    }
    if (liftNotes.length) brief.push(`Airlift: ${liftNotes.join("; ")}.`);

    // anchors: anti-tank teams on an objective of ours, each on a spot of the outer ring
    const anchors = t.anchor > 0 ? outside.filter((unit) => classOfKind(unit.kind) === "at_team").sort((a, b) => a.id - b.id) : [];
    if (anchors.length && anchorAt) {
      const sent = anchors.filter((unit, index) => send(unit, t.spread ? slotAt(anchorAt.at, 7 + index, facingOf(anchorAt)) : anchorAt.at, "attack_move"));
      if (sent.length) brief.push(`Anchors: ${sent.length} anti-tank team${sent.length === 1 ? "" : "s"} to ${anchorAt.id}: while one stands there, the enemy can't win by holding every objective.`);
    }

    // --- the army: coverage and weight, a spot each ---
    const army = outside.filter((unit) => {
      const cls = classOfKind(unit.kind);
      if (anchors.includes(unit)) return false;
      return cls !== null && !["lift", "arty", "supply", "shield", "jet", "aa"].includes(cls) && !memory.refunded.has(unit.id);
    });
    const valueOf = (unit: OwnSummary) => (info(unit.kind)?.cost ?? 100) * Math.max(0.2, unit.health / 100);
    const want = objectives.map(() => 0);
    let left = army.length;
    objectives.forEach((objective, index) => {
      if (left > 0 && objective.owner !== "us") {
        want[index]! += 1;
        left -= 1;
      }
    });
    const weights = objectives.map(
      (objective) =>
        threatAt(objective.at) / 200 + (objective.owner !== "us" ? t.open : 0) + (objective.capturing === "them" ? 2 : 0) + (objective.contested ? 1 : 0),
    );
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    if (left > 0) {
      const extra = apportion(total > 0 ? weights.map((weight) => weight / total) : objectives.map(() => 1 / objectives.length), left);
      extra.forEach((count, index) => (want[index]! += count));
    }
    const ids = objectives.map((objective) => objective.id);
    const kept = new Map<number, number>();
    const free: OwnSummary[] = [];
    const there = objectives.map(() => [] as OwnSummary[]);
    for (const unit of army) {
      const index = ids.indexOf(memory.assigned.get(unit.id)?.objective ?? "");
      if (index >= 0) there[index]!.push(unit);
      else free.push(unit);
    }
    there.forEach((group, index) => {
      group.sort((a, b) => distance(a.at, objectives[index]!.at) - distance(b.at, objectives[index]!.at) || a.id - b.id);
      group.forEach((unit, rank) => (rank < want[index]! ? kept.set(unit.id, index) : free.push(unit)));
    });
    const byWeight = want.map((_, index) => index).sort((a, b) => weights[b]! - weights[a]! || a - b);
    for (const index of byWeight) {
      let gap = want[index]! - [...kept.values()].filter((value) => value === index).length;
      free.sort((a, b) => distance(a.at, objectives[index]!.at) - distance(b.at, objectives[index]!.at) || a.id - b.id);
      while (gap > 0 && free.length) {
        kept.set(free.shift()!.id, index);
        gap -= 1;
      }
    }
    // a spot each: kept where it was, else the lowest free one
    const slotsTaken = objectives.map(() => new Set<number>());
    for (const [id, index] of kept) {
      const before = memory.assigned.get(id);
      if (before && before.objective === ids[index]) slotsTaken[index]!.add(before.slot);
    }
    const assignedNow = new Map<number, { objective: string; slot: number }>();
    for (const unit of army) {
      const index = kept.get(unit.id);
      if (index === undefined) continue;
      const before = memory.assigned.get(unit.id);
      let slot = before && before.objective === ids[index] ? before.slot : -1;
      if (slot < 0) {
        slot = 0;
        while (slotsTaken[index]!.has(slot)) slot += 1;
        slotsTaken[index]!.add(slot);
      }
      assignedNow.set(unit.id, { objective: ids[index]!, slot });
    }
    memory.assigned.clear();
    for (const [id, value] of assignedNow) memory.assigned.set(id, value);

    const ourValue = objectives.map((_, index) => army.filter((unit) => kept.get(unit.id) === index).reduce((sum, unit) => sum + valueOf(unit), 0));
    const moves: string[] = [];
    objectives.forEach((objective, index) => {
      const units = army.filter((unit) => kept.get(unit.id) === index);
      if (!units.length) return;
      let base = objective;
      const theirs = threatAt(objective.at);
      if (t.odds > 0 && objective.owner === "them" && ourValue[index]! < t.odds * theirs) {
        const ours = objectives.filter((other) => other.owner === "us").sort((a, b) => distance(a.at, objective.at) - distance(b.at, objective.at))[0];
        if (ours) {
          base = ours;
          moves.push(`${units.length} for ${objective.id} wait at ${ours.id} (${Math.round(ourValue[index]!)} against ${Math.round(theirs)})`);
        }
      }
      const airDefenceNear = threatAt(base.at, AIR_DEFENCE) > 0;
      let sent = 0;
      for (const unit of units) {
        const cls = classOfKind(unit.kind);
        // firing at a target of its choosing (focus fire, below) near its objective: let it
        const target = memory.focus.get(unit.id);
        if (target !== undefined) {
          if (situation.enemies.some((other) => other.id === target) && distance(unit.at, base.at) <= 300) continue;
          memory.focus.delete(unit.id);
          memory.goals.delete(unit.id);
        }
        const slot = memory.assigned.get(unit.id)!.slot;
        let goal = t.spread ? slotAt(base.at, slot, facingOf(base)) : base.at;
        if ((cls === "attack_heli" || cls === "scout") && unit.category === "hel" && t.standoff > 0 && airDefenceNear) {
          goal = toward(base.at, context.home, t.standoff, context.mapSize);
        }
        // a squad's carrier is sent like the rest; it unloads once there (below)
        if (send(unit, goal, "attack_move")) sent += 1;
      }
      if (sent) moves.push(`${sent} to ${base.id}${base === objective ? "" : ` (for ${objective.id})`}`);
    });
    if (moves.length) {
      brief.push(
        `Coverage: ${moves.join("; ")}. Wanted ${objectives.map((objective, index) => `${objective.id} ${want[index]}`).join(", ")}: one for each objective we don't hold, the rest by the enemies about each.`,
      );
    }

    // squads aboard an IFV: unloaded once at their objective
    const unloads: string[] = [];
    for (const unit of army) {
      const riders = aboard.get(unit.id);
      if (!riders?.length || memory.unloading.has(unit.id)) continue;
      const spot = memory.assigned.get(unit.id);
      const objective = objectives.find((other) => other.id === spot?.objective);
      if (objective && distance(unit.at, objective.at) <= 90) {
        memory.unloading.add(unit.id);
        orders.push({ kind: "unload", units: [unit.id], goal: objective.at });
        unloads.push(`${unit.name} ${unit.id} on ${objective.id}`);
      }
    }
    for (const id of [...memory.unloading]) if (!aboard.has(id)) memory.unloading.delete(id);
    if (unloads.length) brief.push(`Unloading: ${unloads.join("; ")}.`);

    // air defence: with the most of ours, or where their aircraft are
    const shields = outside.filter((unit) => classOfKind(unit.kind) === "aa");
    if (shields.length) {
      const airAt = objectives.map((objective) => threatAt(objective.at, AIR));
      const best = objectives
        .map((objective, index) => ({ objective, score: airAt[index]! * 2 + ourValue[index]! }))
        .sort((a, b) => b.score - a.score)[0]!.objective;
      let slot = 7;
      const sent = shields.filter((unit) => send(unit, t.spread ? slotAt(best.at, slot++, facingOf(best) + Math.PI) : best.at, "attack_move"));
      if (sent.length) brief.push(`Air defence: ${sent.length} with the army at ${best.id}${enemy.air ? ` (their aircraft seen: ${Math.round(enemy.air)} credits' worth)` : ""}.`);
    }
    // air defence that sets up: behind the most wanted objective, set up
    for (const unit of outside.filter((other) => classOfKind(other.kind) === "shield")) {
      const spot = toward((wantedObjective ?? objectives[0]!).at, context.home, 300, context.mapSize);
      if (send(unit, spot, "move")) continue;
      if (unit.state === "idle" && distance(unit.at, spot) <= 60) orders.push({ kind: "set_deployment", units: [unit.id], deployed: true });
    }
    // aircraft: where the most enemies are
    for (const unit of outside.filter((other) => classOfKind(other.kind) === "jet")) {
      const hot = objectives.map((objective) => ({ objective, threat: threatAt(objective.at) })).sort((a, b) => b.threat - a.threat)[0]!;
      send(unit, hot.objective.at, "attack_move");
    }

    // --- focus fire: the most dangerous enemy in reach ---
    if (t.focus && situation.enemies.length) {
      const flying = army.some((unit) => unit.category === "hel");
      const danger = (kind: string, cost: number | null) => {
        const cls = classOfKind(kind);
        const weight = cls === "tank" ? 3 : cls === "hunter" || cls === "at_team" ? 2 : cls && AIR_DEFENCE.includes(cls) && flying ? 2.5 : cls === "arty" ? 2 : 1;
        return weight * (cost ?? 150);
      };
      const focusNotes: string[] = [];
      const targets = [...situation.enemies].sort((a, b) => danger(b.kind, b.cost) - danger(a.kind, a.cost) || Number(!!b.damaged) - Number(!!a.damaged));
      for (const unit of army) {
        const cls = classOfKind(unit.kind);
        if (!cls || !["tank", "hunter", "attack_heli", "ifv"].includes(cls)) continue;
        // on its way elsewhere: its attack-move fights what it meets
        const spot = objectives.find((objective) => objective.id === memory.assigned.get(unit.id)?.objective);
        if (spot && distance(unit.at, spot.at) > 300) continue;
        const reach = (info(unit.kind)?.rangeM ?? 0) * 0.9;
        const target = targets.find((other) => {
          const otherCls = classOfKind(other.kind);
          if (otherCls && AIR.includes(otherCls)) return false;
          // an IFV's autocannon doesn't go through a tank's front
          if (cls === "ifv" && otherCls === "tank") return false;
          return distance(unit.at, other.at) <= reach;
        });
        if (!target || memory.focus.get(unit.id) === target.id) continue;
        if (danger(target.kind, target.cost) < 300) continue;
        memory.focus.set(unit.id, target.id);
        memory.goals.delete(unit.id);
        orders.push({ kind: "attack", units: [unit.id], target: { kind: "identified", id: target.id } });
        focusNotes.push(`${unit.name} ${unit.id} → ${target.name} ${target.id}`);
      }
      if (focusNotes.length) brief.push(`Focus fire on the most dangerous in reach: ${focusNotes.join("; ")}.`);
    }

    // --- smoke: a vehicle hit with enemies about ---
    if (t.smoke) {
      const smoked: string[] = [];
      for (const unit of outside) {
        const before = memory.health.get(unit.id);
        if (
          before !== undefined &&
          unit.smoke &&
          info(unit.kind)?.maxHp &&
          before - unit.health >= 15 &&
          situation.timeS - (memory.smoked.get(unit.id) ?? -Infinity) >= 30 &&
          situation.enemies.some((other) => distance(other.at, unit.at) <= 900)
        ) {
          orders.push({ kind: "pop_smoke", units: [unit.id] });
          memory.smoked.set(unit.id, situation.timeS);
          smoked.push(`${unit.name} ${unit.id} (${before}% → ${unit.health}%)`);
        }
      }
      if (smoked.length) brief.push(`Smoke: ${smoked.join(", ")}, hit with enemies about.`);
    }
    for (const unit of own) memory.health.set(unit.id, unit.health);

    return this.answer(orders, brief, enemy);
  }

  /** The objective the next purchases head for: the most wanted by the same weights as the army's. */
  private mostWanted(objectives: ObjectiveSummary[], threatAt: (at: Point) => number): ObjectiveSummary | null {
    if (!objectives.length) return null;
    const weight = (objective: ObjectiveSummary) =>
      threatAt(objective.at) / 200 + (objective.owner !== "us" ? this.tactics.open : 0) + (objective.capturing === "them" ? 2 : 0);
    return [...objectives].sort((a, b) => weight(b) - weight(a) || a.fromHome - b.fromHome)[0]!;
  }

  /** The objective we don't hold farthest from here (a helicopter's squad goes where the ground army is slowest to). */
  private farthestOpen(objectives: ObjectiveSummary[], from: Point): ObjectiveSummary | null {
    return [...objectives].filter((objective) => objective.owner !== "us").sort((a, b) => distance(b.at, from) - distance(a.at, from))[0] ?? null;
  }

  private buy(
    context: BattleContext,
    situation: Situation,
    enemy: { air: number; armour: number; light: number; airDefence: number },
    objectives: ObjectiveSummary[],
    destination: Point,
    anchorAt: ObjectiveSummary | null,
    orders: CommanderOrder[],
    brief: string[],
  ) {
    const t = this.tactics;
    const memory = this.memory;
    const wallet = situation.wallet!;
    const info = (kind: string) => context.units[kind];
    const shop = shopOf(context, situation);
    const cheapest = (cls: UnitClass) => shop.filter((item) => classOf(info(item.key)) === cls).sort((a, b) => a.cost - b.cost || a.key.localeCompare(b.key));
    const pick = (cls: UnitClass): ShopItem | undefined => {
      const items = cheapest(cls);
      // a faction without mobile air defence (the Eastern one) gets the kind that sets up
      if (cls === "aa" && !items.length) return cheapest("shield")[0];
      // the best tank, attack helicopter, IFV and ATGM carrier (the M1E3 and the Apache are what kill, #416); the cheapest of the rest
      return ["tank", "attack_heli", "ifv", "hunter", "at_team"].includes(cls) ? items.at(-1) : items[0];
    };
    const squadFor = (carrier: ShopItem | undefined): ShopItem | undefined => {
      if (!carrier) return undefined;
      const seats = carrier.seats ?? 0;
      const fits = (item: ShopItem) => (info(item.key)?.squadSize ?? 99) <= seats;
      // against armour an anti-tank team, else riflemen
      const order: UnitClass[] = enemy.armour > enemy.light ? ["at_team", "rifles"] : ["rifles", "at_team"];
      for (const cls of order) {
        const items = cheapest(cls).filter(fits);
        const item = cls === "at_team" ? items.at(-1) : items[0];
        if (item) return item;
      }
      return undefined;
    };

    let credits = wallet.credits;
    let fielded = (wallet.units ?? situation.own.length) + wallet.pending.length;
    const cap = wallet.cap ?? context.rules.maxUnits ?? 30;
    const bought: string[] = [];
    const push = (item: ShopItem, carrier: ShopItem | null, to: Point) => {
      orders.push({ kind: "confirm_purchase", variant: item.key, carrier: carrier?.key ?? null, destination: to });
      credits -= item.cost + (carrier?.cost ?? 0);
      fielded += carrier ? 2 : 1;
      bought.push(carrier ? `${item.name} aboard a ${carrier.name}` : item.name);
    };

    // the opening
    while (memory.opened < t.opening.length && fielded < cap) {
      const token = t.opening[memory.opened]!;
      let item: ShopItem | undefined;
      let carrier: ShopItem | undefined;
      let to = destination;
      if (token === "squad@lift" || token === "squad@ifv") {
        carrier = pick(token === "squad@lift" ? "lift" : "ifv");
        if (token === "squad@lift") carrier = cheapest("lift").find((lift) => (lift.seats ?? 0) >= 8) ?? carrier;
        item = squadFor(carrier);
        if (token === "squad@lift") to = this.farthestOpen(objectives, context.home)?.at ?? destination;
      } else if ((BUYS as readonly string[]).includes(token)) item = pick(token as UnitClass);
      else item = shop.filter((option) => option.name.startsWith(token)).sort((a, b) => a.cost - b.cost)[0];
      if (!item) {
        memory.opened += 1;
        continue;
      }
      if (item.cost + (carrier?.cost ?? 0) > credits) break;
      push(item, carrier ?? null, to);
      memory.opened += 1;
    }

    // anchors, once the opening is bought
    if (memory.opened >= t.opening.length && t.anchor > 0 && anchorAt) {
      const team = pick("at_team");
      const isTeam = (kind: string) => classOf(info(kind)) === "at_team";
      let anchors = situation.own.filter((unit) => isTeam(unit.kind) && carrierOf(unit) === null).length + wallet.pending.filter((purchase) => isTeam(purchase.kind)).length;
      while (team && anchors < t.anchor && fielded < cap && team.cost <= credits) {
        push(team, null, anchorAt.at);
        anchors += 1;
      }
    }

    // the mix, adapted to what has been seen
    if (memory.opened >= t.opening.length) {
      const have = new Map<BuyClass, number>(BUYS.map((cls) => [cls, 0]));
      const count = (kind: string) => {
        const raw = classOf(info(kind));
        // a squad on its way rides the IFV bought with it (the purchase is the squad's)
        const cls = raw === "shield" ? "aa" : raw === "rifles" || raw === "at_team" ? "ifv" : raw;
        if (cls && have.has(cls as BuyClass)) have.set(cls as BuyClass, have.get(cls as BuyClass)! + 1);
      };
      for (const unit of situation.own) if (!this.memory.refunded.has(unit.id)) count(unit.kind);
      for (const purchase of wallet.pending) count(purchase.kind);
      let saving: string | null = null;
      const a = t.adapt;
      const share: Record<BuyClass, number> = {
        tank: t.mix.tank + (a * enemy.armour) / 800,
        runner: objectives.some((objective) => objective.owner !== "us") ? t.mix.runner : t.mix.runner / 3,
        aa: t.mix.aa + (a * enemy.air) / 300,
        attack_heli: enemy.airDefence >= 400 ? t.mix.attack_heli * Math.max(0, 1 - a) : t.mix.attack_heli + (a * enemy.armour) / 1200,
        ifv: t.mix.ifv + (a * enemy.light) / 600,
        hunter: t.mix.hunter + (a * enemy.armour) / 1600,
      };
      const max: Record<BuyClass, number> = {
        ...t.max,
        aa: Math.max(t.max.aa, enemy.air > 0 ? Math.min(4, 1 + Math.ceil((a * enemy.air) / 600)) : 0),
      };
      const totalShare = BUYS.reduce((sum, cls) => sum + share[cls], 0) || 1;
      let guard = 0;
      while (fielded < cap && bought.length < 6 && guard++ < 12) {
        const after = [...have.values()].reduce((sum, value) => sum + value, 0) + 1;
        const order = BUYS.filter((cls) => share[cls] / totalShare >= 0.02 && have.get(cls)! < max[cls] && pick(cls))
          .map((cls) => ({ cls, gap: (share[cls] / totalShare) * after - have.get(cls)! }))
          .sort((x, y) => y.gap - x.gap);
        let chosen: { cls: BuyClass; item: ShopItem; carrier: ShopItem | null } | null = null;
        if (!BUYS.some((cls) => pick(cls))) {
          // a narrowed shop (an authored scenario's) with none of the mix: what it has, cheapest first, to hold with
          const item = shop.filter((option) => option.cost <= credits).sort((x, y) => x.cost - y.cost || x.key.localeCompare(y.key))[0];
          if (!item || bought.length >= 4) break;
          push(item, null, destination);
          continue;
        }
        for (const { cls } of order) {
          const item = pick(cls)!;
          // infantry rides: an IFV (or APC) bought with a squad aboard when there's room in the purse and the cap
          const squad = t.carry && (cls === "ifv" || classOf(info(item.key)) === "apc") && fielded + 2 <= cap ? squadFor(item) : undefined;
          if (squad && squad.cost + item.cost <= credits) {
            chosen = { cls, item: squad, carrier: item };
            break;
          }
          if (item.cost <= credits) {
            chosen = { cls, item, carrier: null };
            break;
          }
          if (t.save) {
            saving = `${item.name} (${item.cost})`;
            break;
          }
        }
        if (!chosen) break;
        push(chosen.item, chosen.carrier, destination);
        have.set(chosen.cls, have.get(chosen.cls)! + 1);
      }
      const mix = BUYS.filter((cls) => share[cls] > 0)
        .map((cls) => `${cls} ${have.get(cls)}/${(share[cls] / totalShare).toFixed(2)}`)
        .join(", ");
      brief.push(`Mix (have/share): ${mix}${saving ? `; saving for a ${saving}, ${Math.round(credits)} credits` : ""}.`);
    }
    if (bought.length) brief.push(`Buying ${bought.join(", ")} for ${Math.round(wallet.credits)} credits, sent to [${destination.join(", ")}].`);
  }

  private answer(orders: CommanderOrder[], brief: string[], enemy: { air: number; armour: number; light: number; airDefence: number }): CommanderDecision {
    const seen =
      `Seen in the last ${SEEN_FOR_S} s: armour ${Math.round(enemy.armour)}, aircraft ${Math.round(enemy.air)}, ` +
      `light units and infantry ${Math.round(enemy.light)}, air defence ${Math.round(enemy.airDefence)} credits' worth.`;
    const explanation = [...brief, seen].join("\n\n").slice(0, 4000);
    return {
      plan: `Tactician “${this.tactics.name}”: hold every objective (one unit on each we don't hold, the rest where the enemies are), spaced out; buy against what is seen.`,
      rationale: (brief.length ? brief.join(" ") : "Holding: nothing new to order.").slice(0, 1200),
      explanation,
      // the game takes 30 a decision: purchases and the army's first
      orders: orders.slice(0, 30),
      reply: "",
    };
  }
}

/** What may be bought now: the shop, or a narrowed scenario's offers. */
function shopOf(context: BattleContext, situation: Situation): ShopItem[] {
  const items = context.shop.filter((item) => item.cost > 0);
  if (!situation.offered) return items;
  const offered = new Set(situation.offered.map((offer) => offer.kind));
  return items.filter((item) => offered.has(item.key));
}

export const SCRIPTED_REPLY = "I'm the scripted commander: I play by rules and can't read instructions. Switch this AI to Claude on the Agents page to command it.";

/** A scripted agent's commander (#468): the tactician with its default rules. */
export class ScriptedCommander extends TacticianCommander {
  constructor() {
    super({});
  }
}
