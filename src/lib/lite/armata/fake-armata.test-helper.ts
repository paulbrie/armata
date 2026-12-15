import type { WireOrder } from "@/schemas/armata/orders";
import type { SimTickResult } from "@/schemas/armata/sim";
import { BriefingSchema } from "@/schemas/armata/briefing";
import { buildBattleContext, type BattleContext } from "@/lib/armata/situation";
import { sampleBriefing } from "@/lib/armata/fixtures/briefing";
import type { ArmataGame } from "./match";

/**
 * A stand-in for Armata's engine in tests (#733): a few rules, enough for a seat to buy, move, fight and be scored.
 * Units walk 10 m/s to their goal; a blue unit within 400 m of a red one aims at it and takes 50 of its strength a
 * second (a squad's soldiers, a vehicle's hp); red stands. The views have the shapes the decoder's `toPlain` gives.
 */

const catalog = sampleBriefing.rules.catalog[0]!.units;

/**
 * #930: East's units with weapons as Armata's briefing says them (`targets.ground` by class), for the standoff's tests
 * (`fakeBriefing(you, true)`): a T-90 (a gun to 700 m, a missile to 900 m against vehicles), a Mi-28 (missiles at
 * vehicles to 650 m) and a Pantsir (missiles at what flies only). Kept out of the others' catalogue: East's script buys from it.
 */
const STANDOFF_UNITS = {
  eastern_t_90_t_90m_proryv: {
    name: "T-90M",
    roles: ["mbt"],
    cost: 370,
    roster: { factions: ["eastern"], category: "veh" },
    body: { hull: { hp: 200 } },
    mounts: [{ weapons: ["tank_gun", { name: "9M119", row: "tank_missile" }] }],
  },
  eastern_mi_28_havoc_mi_28nm: {
    name: "Mi-28NM",
    roles: ["helicopter"],
    cost: 390,
    roster: { factions: ["eastern"], category: "hel" },
    body: { hull: { hp: 150 } },
    mounts: [{ weapons: ["heli_atgm"] }],
  },
  eastern_pantsir_pantsir_sm: {
    name: "Pantsir-SM",
    roles: ["air_defense"],
    cost: 230,
    roster: { factions: ["eastern"], category: "sup" },
    body: { hull: { hp: 120 } },
    mounts: [{ weapons: ["sam"] }],
  },
};

const STANDOFF_WEAPONS = {
  tank_gun: { range_m: 700, targets: { ground: { range_m: 700, classes: ["infantry", "vehicle"] } } },
  tank_missile: { range_m: 900, targets: { ground: { range_m: 900, classes: ["vehicle"] } } },
  sam: { range_m: 1500, targets: { low_air: { range_m: 1000 }, high_air: { range_m: 1500 } } },
  heli_atgm: { range_m: 650, targets: { ground: { range_m: 650, classes: ["vehicle"] } } },
};

/**
 * The sample briefing with lite's five West machines in its shop (and red's AI seat), as a duel's red seat when asked.
 * `standoff`: East's armed units too (#930).
 */
export function fakeBriefing(you = 0, standoff = false) {
  return {
    ...sampleBriefing,
    you,
    match_rules: { ...sampleBriefing.match_rules, preparation_s: 60 },
    rules: {
      ...sampleBriefing.rules,
      catalog: [
        {
          units: {
            ...catalog,
            us_m1_abrams_sep_v3_trophy: { name: "M1A2 SEP v3", roles: ["mbt"], cost: 480, roster: { factions: ["us"], category: "veh" }, body: { hull: { hp: 200 } } },
            ah_64e_guardian: { name: "AH-64E", roles: ["helicopter"], cost: 410, roster: { factions: ["us", "europe"], category: "hel" }, body: { hull: { hp: 150 } } },
            us_stryker_m_shorad_gun_and_missile_air_defense_vehicle: {
              name: "M-SHORAD",
              roles: ["air_defense"],
              cost: 170,
              roster: { factions: ["us"], category: "sup" },
              body: { hull: { hp: 90 } },
            },
            us_m977_hemtt_general_resupply: {
              name: "M977 HEMTT",
              roles: ["logistics"],
              cost: 150,
              roster: { factions: ["us"], category: "sup" },
              body: { hull: { hp: 60 } },
              capabilities: { deploy: {}, supply: {} },
            },
            eastern_mig_29_fulcrum_mig_29smt: { name: "MiG-29SMT", roles: ["recon"], cost: 300, roster: { factions: ["eastern"], category: "air" }, body: { hull: { hp: 120 } } },
            f_16c_block_50: { name: "F-16C", roles: ["recon"], cost: 370, roster: { factions: ["us", "europe"], category: "air" }, body: { hull: { hp: 120 } } },
            eastern_ka_52_alligator_ka_52m: { name: "Ka-52M", roles: ["helicopter"], cost: 410, roster: { factions: ["eastern"], category: "hel" }, body: { hull: { hp: 150 } } },
            eastern_bmp_ifv_family_bmp_3: { name: "BMP-3", roles: ["light_vehicle"], cost: 200, roster: { factions: ["eastern"], category: "veh" }, body: { hull: { hp: 90 } }, capabilities: { carriage: { seats: 8 } } },
            us_m109_paladin_m109a7: {
              name: "M109A7",
              roles: ["artillery"],
              cost: 350,
              roster: { factions: ["us"], category: "sup" },
              body: { hull: { hp: 150 } },
              mounts: [{ weapons: ["howitzer"] }],
              capabilities: { deploy: {} },
            },
            ...(standoff ? STANDOFF_UNITS : {}),
          },
        },
      ],
      weapons: { rifle: { range_m: 400 }, howitzer: { range_m: 1300, min_range_m: 150, trajectory: "indirect" }, ...(standoff ? STANDOFF_WEAPONS : {}) },
    },
  };
}

export const fakeContext = (you = 0, standoff = false): BattleContext => buildBattleContext(BriefingSchema.parse(fakeBriefing(you, standoff)));

interface FakeUnit {
  id: number;
  side: "blue" | "red";
  owner: number;
  kind: string;
  x: number;
  y: number;
  hp: number;
  memberHp: number[];
  goal: [number, number] | null;
  target: number | null;
  engagement: string;
  hold: { host: { id: number; kind: string }; phase: string } | null;
  /** a jet out of fuel, on its way out by its side's edge */
  withdrawing?: boolean;
  /**
   * #930: rounds left (a howitzer's: it fires one every `ROUND_S` at the enemy it was told to attack, within 1,300 m);
   * absent: its weapons never run out. `wastes`: it fires them at nothing, whatever it's told
   */
  rounds?: number;
  attack?: number | null;
  reloadS?: number;
  wastes?: boolean;
}

/** #930: a howitzer's round every this many seconds (Armata's: a 5 s reload) */
const ROUND_S = 5;

interface KillEvent {
  kind: "kill";
  tick: number;
  side: string;
  unitId: number;
  unitKind: string;
  killer: { side: string; unitId: number; unitKind: string } | null;
}

export class FakeArmata implements ArmataGame {
  tick = 0;
  readonly tickHz = 10;
  phase: "preparation" | "battle" = "preparation";
  credits = 1000;
  readonly units: FakeUnit[] = [];
  readonly events: KillEvent[] = [];
  /** every step's orders, as sent */
  readonly sent: { tick: number; orders: { player: string; order: WireOrder; side?: string }[] }[] = [];
  private nextId = 1;
  private readonly context = fakeContext();

  /** what West's purchases take the field with: this share of their strength (a supply truck has work then) */
  spawnStrength = 1;
  /** a point a second for each objective a side holds (Armata's score), when set */
  scoring = false;
  /** #770: Armata ends the match at this tick, blue winning (null: it never ends by itself; the match is cut) */
  endsAtTick: number | null = null;
  readonly score = { blue: 0, red: 0 };
  /** whether the views carry the match report (Armata's comes only when a match ends by itself) */
  report = true;
  /** units that leave by themselves (a jet out of fuel): withdrawing from `withdrawS`, gone at `goneS` (seconds of
   * battle); `withdraw` false: gone without withdrawing, as a unit shot down out of sight */
  readonly departures: { id: number; withdrawS: number; goneS: number; withdraw: boolean }[] = [];
  /** units refunded (sent home: gone) */
  readonly refunded: number[] = [];
  /** the match's narrowed shop (a squad with its carrier), as a view's `offered`; null: the whole shop */
  offered: { kind: string; carrier: string | null }[] | null = null;

  constructor(red: { kind: string; at: [number, number]; hp?: number }[] = [{ kind: "eastern_rifle_squad", at: [888, 900] }]) {
    for (const each of red) {
      const unit = this.spawn("red", 1, each.kind, each.at);
      if (each.hp !== undefined) unit.hp = each.hp;
    }
  }

  spawn(side: "blue" | "red", owner: number, kind: string, [x, y]: [number, number]): FakeUnit {
    const info = this.context.units[kind];
    const squad = info?.squadSize ?? 0;
    const unit: FakeUnit = {
      id: this.nextId++,
      side,
      owner,
      kind,
      x,
      y,
      hp: squad ? 0 : (info?.maxHp ?? 100),
      memberHp: squad ? new Array<number>(squad).fill(100) : [],
      goal: null,
      target: null,
      engagement: "fire_at_will",
      hold: null,
    };
    this.units.push(unit);
    return unit;
  }

  private strength(unit: FakeUnit): number {
    return unit.memberHp.length ? unit.memberHp.reduce((sum, hp) => sum + hp, 0) : unit.hp;
  }

  async step(orders: { player: string; order: WireOrder; side?: string }[], ticks: number): Promise<SimTickResult> {
    this.sent.push({ tick: this.tick, orders });
    // an ack per order, in order: a purchase it can't afford is refused
    const acks = orders.map(({ player, order }) => ({ player, ack: { error: this.apply(order) ? null : { reason: "insufficient_credits" }, refused: [] } }));
    const dt = 1 / this.tickHz;
    for (let n = 0; n < ticks; n += 1) {
      this.tick += 1;
      if (this.phase === "preparation" && this.tick / this.tickHz >= 60) this.phase = "battle";
      if (this.phase !== "battle") continue;
      for (const departure of this.departures) {
        const unit = this.units.find((each) => each.id === departure.id);
        if (!unit) continue;
        if (departure.withdraw && this.tick / this.tickHz >= departure.withdrawS) unit.withdrawing = true;
        if (this.tick / this.tickHz >= departure.goneS) this.units.splice(this.units.indexOf(unit), 1);
      }
      if (this.scoring) {
        for (const objective of this.context.objectives) {
          const near = (side: string) => this.units.some((unit) => unit.side === side && Math.hypot(unit.x - objective.center[0], unit.y - objective.center[1]) <= objective.radius);
          if (near("blue") && !near("red")) this.score.blue += dt;
          if (near("red") && !near("blue")) this.score.red += dt;
        }
      }
      for (const unit of this.units) {
        // a squad aboard rides where its carrier goes
        if (unit.hold) {
          const host = this.units.find((each) => each.id === unit.hold!.host.id);
          if (host) {
            unit.x = host.x;
            unit.y = host.y;
          }
          continue;
        }
        if (!unit.goal) continue;
        const dx = unit.goal[0] - unit.x;
        const dy = unit.goal[1] - unit.y;
        const d = Math.hypot(dx, dy);
        const move = Math.min(d, 10 * dt);
        if (d > 0) {
          unit.x += (dx / d) * move;
          unit.y += (dy / d) * move;
        }
        if (d <= move) unit.goal = null;
      }
      // #930: a howitzer fires a round every ROUND_S at the enemy it was told to attack, in its reach (or at nothing)
      for (const unit of this.units) {
        if (unit.rounds === undefined || unit.rounds <= 0) continue;
        unit.reloadS = Math.max(0, (unit.reloadS ?? 0) - dt);
        if (unit.reloadS > 1e-9) continue;
        const target = unit.attack === undefined || unit.attack === null ? undefined : this.units.find((each) => each.id === unit.attack);
        if (!unit.wastes && !(target && Math.hypot(target.x - unit.x, target.y - unit.y) <= 1300)) continue;
        unit.rounds -= 1;
        unit.reloadS = ROUND_S;
      }
      // a supply truck mends its side's vehicles within 50 m (5 hp a second here)
      for (const truck of this.units.filter((each) => each.kind.includes("hemtt"))) {
        for (const unit of this.units) {
          if (unit === truck || unit.side !== truck.side || unit.memberHp.length || Math.hypot(unit.x - truck.x, unit.y - truck.y) > 50) continue;
          unit.hp = Math.min(this.context.units[unit.kind]?.maxHp ?? unit.hp, unit.hp + 5 * dt);
        }
      }
      for (const unit of this.units.filter((each) => each.side === "blue" && !each.hold)) {
        const enemies = this.units.filter((each) => each.side === "red").map((each) => ({ each, d: Math.hypot(each.x - unit.x, each.y - unit.y) }));
        enemies.sort((a, b) => a.d - b.d);
        const enemy = enemies[0];
        if (!enemy || enemy.d > 400) {
          unit.target = null;
          continue;
        }
        unit.target = enemy.each.id;
        let damage = 50 * dt;
        if (enemy.each.memberHp.length) {
          for (let i = 0; i < enemy.each.memberHp.length && damage > 0; i += 1) {
            const take = Math.min(enemy.each.memberHp[i]!, damage);
            enemy.each.memberHp[i]! -= take;
            damage -= take;
          }
        } else enemy.each.hp -= damage;
        if (this.strength(enemy.each) <= 0.001) {
          this.units.splice(this.units.indexOf(enemy.each), 1);
          this.events.push({ kind: "kill", tick: this.tick, side: "red", unitId: enemy.each.id, unitKind: enemy.each.kind, killer: { side: "blue", unitId: unit.id, unitKind: unit.kind } });
        }
      }
    }
    return { tick: this.tick, digest: "fake", finished: this.ended(), acks, observation: this.view("blue") };
  }

  private ended(): boolean {
    return this.endsAtTick !== null && this.tick >= this.endsAtTick;
  }

  /** false: refused */
  private apply(order: WireOrder): boolean {
    const units = ((order.units as number[] | undefined) ?? []).map((id) => this.units.find((unit) => unit.id === id)).filter((unit): unit is FakeUnit => !!unit);
    switch (order.kind) {
      case "ready":
        this.phase = "battle";
        break;
      case "confirm_purchase": {
        const carrier = (order.carrier as string | null | undefined) ?? null;
        if (this.offered && !this.offered.some((offer) => offer.kind === order.variant && offer.carrier === carrier)) return false;
        // as Armata: no squad on foot
        if (!carrier && this.context.units[order.variant as string]?.squadSize) return false;
        const cost = (this.context.units[order.variant as string]?.cost ?? Infinity) + (carrier ? (this.context.units[carrier]?.cost ?? Infinity) : 0);
        if (cost > this.credits) return false;
        this.credits -= cost;
        const squad = this.spawn("blue", 0, order.variant as string, [1000, 1490]);
        if (squad.memberHp.length) squad.memberHp = squad.memberHp.map((hp) => hp * this.spawnStrength);
        else if (!(order.variant as string).includes("hemtt")) squad.hp *= this.spawnStrength;
        if (carrier) {
          const ride = this.spawn("blue", 0, carrier, [1000, 1490]);
          squad.hold = { host: { id: ride.id, kind: carrier }, phase: "inside" };
        }
        break;
      }
      case "move":
      case "attack_move":
        for (const unit of units) {
          unit.goal = order.goal as [number, number];
          unit.attack = null;
        }
        break;
      case "attack":
        for (const unit of units) unit.attack = (order.target as { id: number }).id;
        break;
      case "stop":
        for (const unit of units) unit.goal = null;
        break;
      case "refund":
        for (const unit of units) {
          this.refunded.push(unit.id);
          this.units.splice(this.units.indexOf(unit), 1);
        }
        break;
      case "occupy_building":
        // a squad walks in at once (the test's)
        for (const unit of units) {
          unit.hold = { host: { id: order.building as number, kind: "building" }, phase: "inside" };
          unit.goal = null;
        }
        break;
      case "unload":
        for (const carrier of units) for (const unit of this.units) if (unit.hold?.host.id === carrier.id) unit.hold = null;
        break;
      case "set_engagement":
        for (const unit of units) unit.engagement = order.policy as string;
        break;
    }
    return true;
  }

  view(side: string): unknown {
    const own = this.units.filter((unit) => unit.side === side);
    const others = this.units.filter((unit) => unit.side !== side);
    const identified = others.filter((enemy) => own.some((unit) => Math.hypot(unit.x - enemy.x, unit.y - enemy.y) <= 800));
    const objectives = this.context.objectives.map((objective) => {
      const near = (s: string) => this.units.some((unit) => unit.side === s && Math.hypot(unit.x - objective.center[0], unit.y - objective.center[1]) <= objective.radius);
      return { id: objective.id, center: objective.center, radiusM: objective.radius, owner: near("blue") && !near("red") ? "blue" : near("red") && !near("blue") ? "red" : null, capturing: null, captureProgress: 0, contested: false };
    });
    return {
      tick: this.tick,
      own: own.map((unit) => ({
        id: unit.id,
        owner: unit.owner,
        kind: unit.kind,
        position: [unit.x, unit.y, 0],
        hp: unit.hp,
        memberHp: unit.memberHp,
        state: unit.goal ? "moving" : "idle",
        engagement: unit.engagement,
        suppression: "none",
        goal: unit.goal,
        smoke: null,
        withdrawing: unit.withdrawing ?? false,
        hold: unit.hold,
        steps: [],
        mounts: [{ ammo: [unit.rounds ?? null], target: unit.target === null ? null : { kind: "identified", id: unit.target } }],
      })),
      identified: identified.map((enemy) => ({ id: enemy.id, kind: enemy.kind, position: [enemy.x, enemy.y, 0] })),
      contacts: [],
      skirmish: {
        phase: this.phase,
        players: [{ index: side === "blue" ? 0 : 1, id: side === "blue" ? "blue-1" : "red-1", credits: this.credits, cap: 30, unitCount: own.length, pending: [], offered: this.offered }],
        scores: [Math.round(this.score.blue), Math.round(this.score.red)],
        result: this.ended() ? "blue" : null,
        objectives,
        report: this.report ? { events: this.events } : null,
      },
      notes: [],
    };
  }
}
