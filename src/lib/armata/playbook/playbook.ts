import { z } from "zod";
import type { CommanderDecision, CommanderOrder, Point } from "@/schemas/armata/orders";
import type { Commander, DecisionInput } from "@/lib/armata/commanders/types";
import { apportion } from "@/lib/armata/tnn/policy";
import { distance, type BattleContext, type ObjectiveSummary, type OwnSummary, type Situation, type UnitInfo } from "@/lib/armata/situation";

/**
 * A hand-written strategy (#416): what I play to find how the built-in AI is beaten, before a network learns it.
 * Its settings come with the test or the watch (the bridge's `--playbook '<json>'`), so a new idea needs no build.
 *
 * - The army: shares by role or name, the cheapest to the dearest match, bought where it is most below its share.
 * - The ground army moves together, onto one objective at a time: the nearest of ours they are taking, else the
 *   nearest we don't hold, else the one of ours with the most enemies about.
 * - Artillery stands back from that objective by a share of its reach, sets up, and fires at the enemies seen
 *   nearest it (the built-in AI doesn't dodge shelling). Supply trucks set up beside it.
 * - Helicopters go with the army, or stop short of the objective.
 */

const PickSchema = z.object({
  /** a catalog role: mbt, light_tank, light_vehicle, artillery, helicopter, air_defense, recon, infantry, at, logistics */
  role: z.string().optional(),
  /** or the start of a unit's name ("M1A2", "HIMARS") */
  name: z.string().optional(),
  share: z.number().min(0),
  /** among the matches by price: 0 the cheapest … 1 the dearest */
  pick: z.number().min(0).max(1).default(0),
  /** at most so many alive or on the way */
  max: z.number().int().min(0).optional(),
  /** only vehicles (true: a hull) or only squads (false) */
  vehicle: z.boolean().optional(),
  /** only what sets up in place to work (true), or only what doesn't (false) */
  deploys: z.boolean().optional(),
  /** carrying at least so many squads (0: none, i.e. not a transport) */
  seats: z.number().int().min(0).optional(),
  /** reaching at least so far, in metres */
  reach: z.number().min(0).optional(),
});

export const PlanSchema = z.object({
  name: z.string().max(40).default("plan"),
  army: z.array(PickSchema).min(1),
  /** bought first, in this order: a name's start, or an `army` entry's index (its unit): the opening, before the mix */
  open: z.array(z.union([z.string(), z.number().int().min(0)])).default([]),
  /** wait for the unit the mix wants, rather than buy something else */
  save: z.boolean().default(true),
  /** buy at all now (false: the credits wait) */
  spend: z.boolean().default(true),
  arty: z
    .object({
      /** where it stands: this share of its reach back from the objective, toward home */
      standoff: z.number().min(0.1).max(1).default(0.6),
      /** fire at what is seen (false: let it pick its own targets) */
      fire: z.boolean().default(true),
    })
    .default({ standoff: 0.6, fire: true }),
  /**
   * recon as spotters (absent: recon fights as the rest): each goes, by plain move, to a spot `ahead` metres past an
   * objective toward the enemy (one objective each, round the objectives), and holds its fire there (it stays unseen,
   * and the artillery fires at what it sees)
   */
  scout: z
    .object({
      ahead: z.number().min(0).max(2000).default(300),
      hold: z.boolean().default(true),
    })
    .optional(),
  push: z
    .object({
      /** ground units gathered at home before the first push (0: each goes as it comes) */
      gather: z.number().int().min(0).default(0),
      /** go back to an objective of ours they are taking, before taking another */
      defend: z.boolean().default(true),
      /** helicopters stop this many metres short of the objective (0: with the army) */
      air: z.number().min(0).default(0),
      /** attack-move (true) or plain move */
      attack: z.boolean().default(true),
      /**
       * one: the whole army on one objective at a time; spread: one unit for each objective we don't hold, the
       * rest where the enemies are (within `threat` m), each unit kept where it was sent while it's wanted there
       */
      mode: z.enum(["one", "spread"]).default("one"),
      threat: z.number().min(100).default(700),
      /** spread: the weight of an objective we don't hold, beside its enemies' (cost / 200 each) */
      open: z.number().min(0).default(2),
      /** spread: an objective they hold is attacked only by this many together; till then they wait at ours nearest it */
      group: z.number().int().min(1).default(1),
      /**
       * spread: an objective we don't hold is gone for only while the units sent there are at least `odds` times the
       * enemies seen about it (0: always); till then they hold ours nearest it (#416: map 191, units fed one by one
       * into red's own objective while ours stood empty)
       */
      odds: z.number().min(0).default(0),
      /** spread: at least so many stay on each objective of ours (after one for each objective we don't hold) */
      keep: z.number().int().min(0).default(0),
      /** spread: how much the enemies about an objective count (× their cost / 200) */
      weigh: z.number().min(0).default(1),
      /** spread: added to each objective's weight, nearest our entry first (a version 5 network's go1…) */
      bias: z.array(z.number()).default([]),
    })
    .default({ gather: 0, defend: true, air: 0, attack: true, mode: "one", threat: 700, open: 2, group: 1, odds: 0, keep: 0, weigh: 1, bias: [] }),
});
export type Plan = z.output<typeof PlanSchema>;
type ArmyPick = Plan["army"][number];

type Role = "arty" | "shield" | "supply" | "air" | "scout" | "ground";

function roleOf(info: UnitInfo | undefined, plan: Plan): Role {
  if (!info) return "ground";
  if (info.indirect) return "arty";
  // air defence that fires only set up (Pantsir, NASAMS…: #416, red's only air-defence vehicles)
  if (info.deploys && info.roles.includes("air_defense")) return "shield";
  if (info.roles.includes("logistics")) return "supply";
  if (info.category === "hel" || info.category === "air") return "air";
  if (plan.scout && info.roles.includes("recon")) return "scout";
  return "ground";
}

/** Whether a unit type is one the entry asks for. */
export function matches(pick: Omit<ArmyPick, "share" | "pick">, info: UnitInfo | undefined): boolean {
  if (!info) return false;
  if (pick.name && !info.name.startsWith(pick.name)) return false;
  if (pick.role && !info.roles.includes(pick.role)) return false;
  if (pick.vehicle !== undefined && (info.maxHp !== null) !== pick.vehicle) return false;
  if (pick.deploys !== undefined && !!info.deploys !== pick.deploys) return false;
  if (pick.seats !== undefined && (pick.seats === 0 ? (info.seats ?? 0) > 0 : (info.seats ?? 0) < pick.seats)) return false;
  if (pick.reach !== undefined && (info.rangeM ?? 0) < pick.reach) return false;
  return true;
}

const round = (point: readonly number[]): Point => [Math.round(point[0]!), Math.round(point[1]!)];

/** The objective the army goes for now (see above). */
export function frontOf(situation: Situation, defend: boolean): ObjectiveSummary | null {
  const byHome = [...situation.objectives].sort((a, b) => a.fromHome - b.fromHome || a.id.localeCompare(b.id));
  if (!byHome.length) return null;
  if (defend) {
    const threatened = byHome.find((objective) => objective.owner === "us" && (objective.capturing === "them" || objective.contested));
    if (threatened) return threatened;
  }
  const open = byHome.find((objective) => objective.owner !== "us");
  if (open) return open;
  const near = (objective: ObjectiveSummary) => situation.enemies.filter((enemy) => distance(enemy.at, objective.at) <= 600).length;
  return [...byHome].sort((a, b) => near(b) - near(a) || b.fromHome - a.fromHome)[0]!;
}

/** A spot `back` metres from `from` toward `to`, kept on the map. */
function toward(from: Point, to: Point, back: number, size: Point): Point {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const length = Math.hypot(dx, dy) || 1;
  const step = Math.min(back, length);
  return round([
    Math.max(20, Math.min(size[0] - 20, from[0] + (dx / length) * step)),
    Math.max(20, Math.min(size[1] - 20, from[1] + (dy / length) * step)),
  ]);
}

/** Where an artillery piece of this reach stands for this objective. */
function artySpot(context: BattleContext, front: Point, info: UnitInfo | undefined, standoff: number): Point {
  const reach = info?.rangeM ?? 1000;
  const least = (info?.minRangeM ?? 0) + 100;
  return toward(front, context.home, Math.max(least, Math.min(reach - 100, standoff * reach)), context.mapSize);
}

/** Where air defence that sets up stands for this objective: behind it, within a third of its reach (#416). */
function shieldSpot(context: BattleContext, front: Point, info: UnitInfo | undefined): Point {
  const reach = info?.rangeM ?? 1000;
  return toward(front, context.home, Math.min(500, reach / 3), context.mapSize);
}

interface ArtyState {
  spot: Point;
  deployed: boolean;
  target: string | null;
}

export class PlaybookCommander implements Commander {
  readonly kind = "scripted" as const;
  readonly model: string;
  private plan: Plan;
  /** the goal each unit was last sent to ("x,y") */
  private readonly goals = new Map<number, string>();
  private readonly arty = new Map<number, ArtyState>();
  /** supply trucks set up */
  private readonly setUp = new Set<number>();
  /** air defence that sets up: where each stands, and whether it is set up */
  private readonly shields = new Map<number, { spot: Point; deployed: boolean }>();
  private pushed = false;
  /** spotters told to hold their fire */
  private readonly holding = new Set<number>();
  /** spread: the objective each unit was given */
  private readonly assigned = new Map<number, string>();
  /** opening purchases made */
  private opened = 0;
  private lastTick = -1;

  constructor(settings: unknown) {
    this.plan = PlanSchema.parse(settings);
    this.model = `playbook ${this.plan.name}`;
  }

  async decide(input: DecisionInput): Promise<CommanderDecision> {
    return this.play(input, this.plan);
  }

  /** One decision with this plan (a version 5 network gives one each time: tnn/policy5.ts). */
  play({ context, situation }: Pick<DecisionInput, "context" | "situation">, plan: Plan): CommanderDecision {
    this.plan = plan;
    if (situation.tick < this.lastTick) {
      this.goals.clear();
      this.arty.clear();
      this.setUp.clear();
      this.shields.clear();
      this.holding.clear();
      this.assigned.clear();
      this.opened = 0;
      this.pushed = false;
    }
    this.lastTick = situation.tick;
    const orders: CommanderOrder[] = [];
    const notes: string[] = [];
    const front = frontOf(situation, plan.push.defend);
    this.homeOf = context.home;
    const info = (kind: string) => context.units[kind];

    // --- buying ---
    const wallet = situation.wallet;
    if (wallet && situation.phase !== "finished" && plan.spend) {
      const shop = context.shop.filter((item) => item.cost > 0);
      const entryOf = (unit: UnitInfo | undefined) => plan.army.findIndex((pick) => matches(pick, unit));
      const itemOf = (pick: ArmyPick) =>
        shop.filter((item) => matches(pick, info(item.key))).sort((a, b) => a.cost - b.cost || a.key.localeCompare(b.key));
      const have = plan.army.map(() => 0);
      for (const unit of situation.own) {
        const index = entryOf(info(unit.kind));
        if (index >= 0) have[index]! += 1;
      }
      for (const purchase of wallet.pending) {
        const index = entryOf(info(purchase.kind));
        if (index >= 0) have[index]! += 1;
      }
      const total = plan.army.reduce((sum, pick) => sum + pick.share, 0) || 1;
      let credits = wallet.credits;
      let fielded = (wallet.units ?? situation.own.length) + wallet.pending.length;
      const cap = wallet.cap ?? context.rules.maxUnits ?? 30;
      const bought: string[] = [];
      while (this.opened < plan.open.length && fielded < cap) {
        const opening = plan.open[this.opened]!;
        const entry = typeof opening === "number" ? plan.army[opening] : undefined;
        const entryItems = entry ? itemOf(entry) : [];
        const item =
          typeof opening === "string"
            ? shop.filter((option) => option.name.startsWith(opening)).sort((a, b) => a.cost - b.cost)[0]
            : entryItems[Math.round(entry!.pick * (entryItems.length - 1))];
        if (!item) {
          this.opened += 1;
          continue;
        }
        if (item.cost > credits) break;
        orders.push({ kind: "confirm_purchase", variant: item.key, carrier: null, destination: front?.at ?? context.home });
        const index = entryOf(info(item.key));
        if (index >= 0) have[index]! += 1;
        credits -= item.cost;
        fielded += 1;
        bought.push(item.name);
        this.opened += 1;
      }
      while (this.opened >= plan.open.length && fielded < cap && bought.length < 6) {
        const after = have.reduce((sum, count) => sum + count, 0) + 1;
        const order = plan.army
          .map((pick, index) => ({ pick, index, gap: (pick.share / total) * after - have[index]! }))
          // a share under 2% is none (a version 5 network's softmax never gives a true 0)
          .filter(({ pick, index }) => pick.share / total >= 0.02 && (pick.max === undefined || have[index]! < pick.max))
          .filter(({ pick }) => itemOf(pick).length > 0)
          .sort((a, b) => b.gap - a.gap || a.index - b.index);
        let chosen: { index: number; item: (typeof shop)[number] } | null = null;
        for (const { pick, index } of order) {
          const options = itemOf(pick);
          const item = options[Math.round(pick.pick * (options.length - 1))]!;
          if (item.cost <= credits) {
            chosen = { index, item };
            break;
          }
          if (plan.save) break;
        }
        if (!chosen) break;
        const role = roleOf(info(chosen.item.key), plan);
        const destination =
          !front || (plan.push.gather && !this.pushed && role === "ground")
            ? context.home
            : role === "arty" || role === "supply"
              ? artySpot(context, front.at, info(chosen.item.key), plan.arty.standoff)
              : role === "scout"
                ? context.home
                : front.at;
        orders.push({ kind: "confirm_purchase", variant: chosen.item.key, carrier: null, destination });
        have[chosen.index]! += 1;
        credits -= chosen.item.cost;
        fielded += 1;
        bought.push(chosen.item.name);
      }
      if (bought.length) notes.push(`buy ${bought.join(", ")}`);
      else if (credits >= 0) notes.push(`${Math.round(credits)} credits`);
    }

    if (situation.phase === "preparation" || !front) {
      return this.answer(orders, notes, front);
    }

    // --- moving ---
    const units = situation.own.filter((unit) => !unit.inside);
    const byRole = (role: Role) => units.filter((unit) => roleOf(info(unit.kind), plan) === role);
    const ground = byRole("ground");
    const air = byRole("air");
    const artillery = byRole("arty");
    const supply = byRole("supply");
    const shields = byRole("shield");
    const scouts = byRole("scout");
    for (const id of [...this.goals.keys()]) if (!units.some((unit) => unit.id === id)) this.goals.delete(id);
    for (const id of [...this.arty.keys()]) if (!artillery.some((unit) => unit.id === id)) this.arty.delete(id);

    const send = (group: OwnSummary[], goal: Point, kind: "move" | "attack_move", what: string) => {
      const key = goal.join(",");
      const going = group.filter(
        (unit) => this.goals.get(unit.id) !== key || (unit.state === "idle" && !unit.order && distance(unit.at, goal) > 80),
      );
      if (!going.length) return;
      for (const unit of going) this.goals.set(unit.id, key);
      orders.push({ kind, units: going.map((unit) => unit.id), goal });
      notes.push(`${going.length} ${what} → ${front.id}`);
    };

    const gathering = plan.push.gather > 0 && !this.pushed && ground.length < plan.push.gather;
    if (plan.push.mode === "spread" && !gathering) {
      this.pushed = true;
      this.spread(situation, [...ground, ...air], orders, notes);
    } else if (gathering) send(ground, context.home, "move", `gather (${ground.length}/${plan.push.gather})`);
    else {
      this.pushed = true;
      send(ground, front.at, plan.push.attack ? "attack_move" : "move", "ground");
    }
    if (air.length && plan.push.mode !== "spread") {
      const goal = plan.push.air > 0 ? toward(front.at, context.home, plan.push.air, context.mapSize) : front.at;
      send(air, goal, "attack_move", "air");
    }

    // --- artillery: stand back, set up, fire at what's seen nearest the front ---
    const deployedNote: string[] = [];
    for (const unit of artillery) {
      const unitInfo = info(unit.kind);
      const spot = artySpot(context, front.at, unitInfo, plan.arty.standoff);
      const state = this.arty.get(unit.id);
      const reach = unitInfo?.rangeM ?? 1000;
      if (!state || distance(state.spot, spot) > 0.25 * reach) {
        if (state?.deployed) orders.push({ kind: "set_deployment", units: [unit.id], deployed: false });
        orders.push({ kind: "move", units: [unit.id], goal: spot });
        this.arty.set(unit.id, { spot, deployed: false, target: null });
        deployedNote.push(`${unit.id} to ${spot.join(",")}`);
        continue;
      }
      if (!state.deployed) {
        if (distance(unit.at, state.spot) <= 60 || (unit.state === "idle" && !unit.order)) {
          orders.push({ kind: "set_deployment", units: [unit.id], deployed: true });
          state.deployed = true;
          deployedNote.push(`${unit.id} sets up`);
        } else deployedNote.push(`${unit.id} ${unit.state} ${Math.round(distance(unit.at, state.spot))}m off`);
        continue;
      }
      if (!plan.arty.fire) continue;
      const least = unitInfo?.minRangeM ?? 0;
      const inReach = (at: readonly number[]) => {
        const d = distance(unit.at, at);
        return d >= least && d <= reach;
      };
      const enemy = situation.enemies
        .filter((other) => inReach(other.at))
        .sort((a, b) => distance(a.at, front.at) - distance(b.at, front.at) || (b.cost ?? 0) - (a.cost ?? 0))[0];
      const contact = enemy
        ? undefined
        : situation.contacts.filter((other) => inReach(other.at)).sort((a, b) => distance(a.at, front.at) - distance(b.at, front.at))[0];
      const target = enemy ? `e${enemy.id}` : contact ? `c${contact.id}` : null;
      if (target && target !== state.target) {
        orders.push({
          kind: "attack",
          units: [unit.id],
          target: enemy ? { kind: "identified", id: enemy.id } : { kind: "contact", id: contact!.id },
        });
        deployedNote.push(`${unit.id} fires at ${enemy ? `${enemy.name} ${enemy.id}` : `contact ${contact!.id}`}`);
      } else if (!target) deployedNote.push(`${unit.id} ${unit.state}, nothing in reach`);
      state.target = target;
    }
    if (deployedNote.length) notes.push(`arty: ${deployedNote.join("; ")}`);

    // air defence that sets up: behind the front, set up; moved (packed first) when the front moves far
    const shieldNote: string[] = [];
    for (const id of [...this.shields.keys()]) if (!shields.some((unit) => unit.id === id)) this.shields.delete(id);
    for (const unit of shields) {
      const unitInfo = info(unit.kind);
      const spot = shieldSpot(context, front.at, unitInfo);
      const state = this.shields.get(unit.id);
      if (!state || distance(state.spot, spot) > 400) {
        if (state?.deployed) orders.push({ kind: "set_deployment", units: [unit.id], deployed: false });
        orders.push({ kind: "move", units: [unit.id], goal: spot });
        this.shields.set(unit.id, { spot, deployed: false });
        shieldNote.push(`${unit.id} to ${spot.join(",")}`);
      } else if (!state.deployed && (distance(unit.at, state.spot) <= 60 || (unit.state === "idle" && !unit.order))) {
        orders.push({ kind: "set_deployment", units: [unit.id], deployed: true });
        state.deployed = true;
        shieldNote.push(`${unit.id} sets up`);
      }
    }
    if (shieldNote.length) notes.push(`air defence: ${shieldNote.join("; ")}`);

    // spotters: one objective each, a little past it toward the enemy, holding their fire
    if (plan.scout && scouts.length) {
      const objectives = [...situation.objectives].sort((a, b) => a.fromHome - b.fromHome || a.id.localeCompare(b.id));
      const enemy = context.enemyHome ?? toward(front.at, context.home, -1, context.mapSize);
      const placed: string[] = [];
      [...scouts]
        .sort((a, b) => a.id - b.id)
        .forEach((unit, index) => {
          const objective = objectives[index % objectives.length]!;
          const spot = toward(objective.at, enemy, plan.scout!.ahead, context.mapSize);
          const key = spot.join(",");
          if (this.goals.get(unit.id) !== key || (unit.state === "idle" && !unit.order && distance(unit.at, spot) > 80)) {
            this.goals.set(unit.id, key);
            orders.push({ kind: "move", units: [unit.id], goal: spot });
            placed.push(`${unit.id} → past ${objective.id}`);
          }
          if (plan.scout!.hold && !this.holding.has(unit.id)) {
            orders.push({ kind: "set_engagement", units: [unit.id], policy: "return_fire_only" });
            this.holding.add(unit.id);
          }
        });
      if (placed.length) notes.push(`scouts: ${placed.join("; ")}`);
    }

    // supply trucks: beside the first gun, set up
    const anchor = [...this.arty.values()][0]?.spot ?? toward(front.at, context.home, 600, context.mapSize);
    for (const unit of supply) {
      const key = anchor.join(",");
      if (this.goals.get(unit.id) !== key) {
        if (this.setUp.delete(unit.id)) orders.push({ kind: "set_deployment", units: [unit.id], deployed: false });
        this.goals.set(unit.id, key);
        orders.push({ kind: "move", units: [unit.id], goal: anchor });
      } else if (!this.setUp.has(unit.id) && distance(unit.at, anchor) <= 80) {
        orders.push({ kind: "set_deployment", units: [unit.id], deployed: true });
        this.setUp.add(unit.id);
      }
    }
    return this.answer(orders, notes, front);
  }

  /** spread (see `push.mode`): who goes to which objective; each objective's units in one order */
  private spread(situation: Situation, units: OwnSummary[], orders: CommanderOrder[], notes: string[]) {
    const plan = this.plan.push;
    const objectives = [...situation.objectives].sort((a, b) => a.fromHome - b.fromHome || a.id.localeCompare(b.id));
    if (!objectives.length || !units.length) return;
    const threat = objectives.map(
      (objective) =>
        situation.enemies.filter((enemy) => distance(enemy.at, objective.at) <= plan.threat).reduce((sum, enemy) => sum + (enemy.cost ?? 100) / 200, 0) +
        0.5 * situation.contacts.filter((contact) => distance(contact.at, objective.at) <= plan.threat).length,
    );
    const want = objectives.map(() => 0);
    let left = units.length;
    for (let index = 0; index < objectives.length && left > 0; index++) {
      if (objectives[index]!.owner === null || (objectives[index]!.owner === "them" && plan.group <= 1)) {
        want[index]! += 1;
        left -= 1;
      }
    }
    for (let round = 0; round < plan.keep; round++) {
      for (let index = 0; index < objectives.length && left > 0; index++) {
        if (objectives[index]!.owner === "us") {
          want[index]! += 1;
          left -= 1;
        }
      }
    }
    const weights = objectives.map(
      (objective, index) =>
        Math.max(0, plan.weigh * threat[index]! + (objective.owner !== "us" ? plan.open : 0) + (objective.capturing === "them" ? 2 : 0) + (plan.bias[index] ?? 0)),
    );
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    if (left > 0) {
      const extra = total > 0 ? apportion(weights.map((weight) => weight / total), left) : apportion(objectives.map(() => 1 / objectives.length), left);
      extra.forEach((count, index) => (want[index]! += count));
    }
    // keep units where they were sent (nearest first) while wanted there; the rest are free
    const ids = objectives.map((objective) => objective.id);
    const kept = new Map<number, number>();
    const free: OwnSummary[] = [];
    const there = objectives.map(() => [] as OwnSummary[]);
    for (const unit of units) {
      const index = ids.indexOf(this.assigned.get(unit.id) ?? "");
      if (index >= 0) there[index]!.push(unit);
      else free.push(unit);
    }
    there.forEach((group, index) => {
      group.sort((a, b) => distance(a.at, objectives[index]!.at) - distance(b.at, objectives[index]!.at) || a.id - b.id);
      group.forEach((unit, rank) => (rank < want[index]! ? kept.set(unit.id, index) : free.push(unit)));
    });
    // the gaps, most wanted first: the nearest free units
    const order = want.map((count, index) => [weights[index]!, index] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (const [, index] of order) {
      let gap = want[index]! - [...kept.values()].filter((value) => value === index).length;
      free.sort((a, b) => distance(a.at, objectives[index]!.at) - distance(b.at, objectives[index]!.at) || a.id - b.id);
      while (gap > 0 && free.length) {
        kept.set(free.shift()!.id, index);
        gap -= 1;
      }
    }
    this.assigned.clear();
    for (const [id, index] of kept) this.assigned.set(id, ids[index]!);
    objectives.forEach((objective, index) => {
      let goal = objective.at;
      const assignedHere = [...kept.values()].filter((value) => value === index).length;
      const enemiesNear =
        situation.enemies.filter((enemy) => distance(enemy.at, objective.at) <= plan.threat).length +
        situation.contacts.filter((contact) => distance(contact.at, objective.at) <= plan.threat).length;
      const outnumbered = objective.owner !== "us" && plan.odds > 0 && assignedHere < plan.odds * enemiesNear;
      if (outnumbered) {
        const ours = objectives.filter((other) => other.owner === "us").sort((a, b) => distance(a.at, objective.at) - distance(b.at, objective.at))[0];
        if (ours) {
          goal = ours.at;
          notes.push(`${assignedHere} vs ${enemiesNear} at ${objective.id}: hold ${ours.id}`);
        }
      } else if (objective.owner === "them" && plan.group > 1 && assignedHere < plan.group) {
        // too few to take it: they wait at ours nearest it (or at home)
        const ours = objectives.filter((other) => other.owner === "us").sort((a, b) => distance(a.at, objective.at) - distance(b.at, objective.at))[0];
        goal = ours?.at ?? situation.objectives[0]!.at;
        if (!ours) goal = this.homeOf ?? goal;
        notes.push(`${assignedHere}/${plan.group} for ${objective.id} wait`);
      }
      const key = goal.join(",");
      const going = units.filter(
        (unit) =>
          kept.get(unit.id) === index &&
          (this.goals.get(unit.id) !== key || (unit.state === "idle" && !unit.order && distance(unit.at, goal) > 80)),
      );
      if (!going.length) return;
      for (const unit of going) this.goals.set(unit.id, key);
      orders.push({ kind: plan.attack ? "attack_move" : "move", units: going.map((unit) => unit.id), goal });
      notes.push(`${going.length} → ${objective.id}`);
    });
    notes.push(`want ${objectives.map((objective, index) => `${objective.id}:${want[index]}`).join(" ")}`);
  }

  private homeOf: Point | null = null;

  private answer(orders: CommanderOrder[], notes: string[], front: ObjectiveSummary | null): CommanderDecision {
    const where = front ? `${front.id} (${front.owner ?? "nobody"}${front.capturing ? `, ${front.capturing} taking` : ""})` : "none";
    return {
      plan: `Playbook “${this.plan.name}”`,
      rationale: `front ${where}; ${notes.join("; ") || "nothing new"}`.slice(0, 1200),
      orders,
      reply: "",
    };
  }
}
