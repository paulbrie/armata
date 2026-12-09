import type { WireOrder } from "@/schemas/armata/orders";
import type { LiteSimGame, LiteSimUnit } from "./engine";
import type { SimKind } from "./model";

/**
 * Lite Sim's stand-in for Armata's built-in AI (#733): it buys what Armata's East fields, in about the shares seen in
 * our battles against it (Tigrs, squads aboard carriers, ZTQ-15s, supply, scouts, snipers…), spends whenever it can,
 * and sends its army at the zones: most of it at the nearest zone not its own (from its entry), the rest at the next,
 * by attack-move. Artillery sets up within reach of the zone it's given, air defence and supply follow the army,
 * jets and helicopters strike where West is. Pure; it plays through the game's own orders.
 */

/** What East buys, by key ending (the catalogue's), and how often: counted over seven battles on Armata's engine. */
const EAST_BUYS: { key: string; carrier?: string; weight: number }[] = [
  // (Armata's East brings its squads in Ural trucks the shop doesn't sell: here a BTR-82A, and its teams in a Tigr)
  { key: "tigr_tigr_m", weight: 12 },
  { key: "rifle_squad", carrier: "btr_btr_82a", weight: 22 },
  { key: "type_15_ztq_15_light_tank", weight: 26 },
  { key: "ural_4320_general_resupply", weight: 12 },
  { key: "scouts_light_patrol", carrier: "tigr_tigr_m", weight: 16 },
  { key: "sniper_team_asvk_heavy_sniper_team", carrier: "tigr_tigr_m", weight: 11 },
  { key: "bmp_ifv_family_bmp_3", weight: 7 },
  { key: "pantsir_pantsir_sm", weight: 6 },
  { key: "air_defense_team_fn_6", carrier: "tigr_tigr_m", weight: 6 },
  { key: "rpg_team_rpg_7", carrier: "tigr_tigr_m", weight: 5 },
  { key: "bm_21_grad_bm_21_rocket_artillery", weight: 5 },
  { key: "t_14_armata_main_battle_tank", weight: 4 },
  { key: "mig_31_foxhound_mig_31bm", weight: 4 },
  { key: "assault_squad", carrier: "btr_btr_82a", weight: 3 },
];

const THINK_EVERY_S = 5;
/** the share of the army sent at the first zone; the rest goes to the next */
const MAIN_SHARE = 0.65;

interface Buy {
  kind: SimKind;
  carrier: SimKind | null;
  weight: number;
}

export class EastAi {
  private readonly game: LiteSimGame;
  private readonly index: number;
  private readonly random: () => number;
  private readonly buys: Buy[];
  private nextS = 0;
  private want: Buy | null = null;
  /** each unit's zone (by its index among the zones) */
  private readonly zoneOf = new Map<number, number>();

  constructor(game: LiteSimGame, index: number, random: () => number) {
    this.game = game;
    this.index = index;
    this.random = random;
    const faction = game.player(index)?.faction ?? null;
    const catalogue = game.catalogue();
    // the AI's faction's unit whose key ends so
    const find = (ending: string) =>
      catalogue.find((kind) => (faction === null || kind.factions.includes(faction)) && (kind.key === ending || kind.key.endsWith(`_${ending}`))) ?? null;
    this.buys = EAST_BUYS.flatMap((each) => {
      const kind = find(each.key);
      const carrier = each.carrier ? find(each.carrier) : null;
      if (!kind || (each.carrier && !carrier)) return [];
      return [{ kind, carrier, weight: each.weight }];
    });
  }

  private get player() {
    return this.game.player(this.index)!;
  }

  private send(order: Record<string, unknown>): void {
    this.game.order(this.player, order as WireOrder);
  }

  think(timeS: number, phase: string): void {
    if (timeS < this.nextS) return;
    this.nextS = timeS + THINK_EVERY_S;
    this.spend();
    if (phase === "active") this.command();
  }

  private pick(): Buy | null {
    const total = this.buys.reduce((sum, each) => sum + each.weight, 0);
    let roll = this.random() * total;
    for (const each of this.buys) {
      roll -= each.weight;
      if (roll <= 0) return each;
    }
    return this.buys[0] ?? null;
  }

  /** Buys what it picked once it can pay for it (a dear one is saved for), then picks the next. */
  private spend(): void {
    for (let tries = 0; tries < 8; tries += 1) {
      this.want ??= this.pick();
      const want = this.want;
      if (!want) return;
      const cost = want.kind.cost + (want.carrier?.cost ?? 0);
      if (cost > this.player.credits) return;
      const result = this.game.order(this.player, {
        kind: "confirm_purchase",
        variant: want.kind.key,
        carrier: want.carrier?.key ?? null,
        destination: this.zones()[0]?.center ?? null,
      } as unknown as WireOrder);
      if (result.error?.reason === "unit_cap") return;
      this.want = null;
    }
  }

  /** The zones in the order East goes for them: not its own first, nearest its entry first. */
  private zones() {
    const side = this.player.side;
    const entry = this.game.entryOf(side);
    return [...this.game.objectives].sort(
      (a, b) =>
        Number(a.owner === side) - Number(b.owner === side) ||
        Math.hypot(a.center[0] - entry[0], a.center[1] - entry[1]) - Math.hypot(b.center[0] - entry[0], b.center[1] - entry[1]),
    );
  }

  private command(): void {
    const side = this.player.side;
    const mine = this.game.units.filter((unit) => unit.owner === this.index && !unit.hold);
    const zones = this.zones();
    if (!zones.length) return;
    const first = zones[0]!;
    const second = zones[1] ?? first;
    // the army split between the two zones it wants, the split kept per unit
    const ground = mine.filter((unit) => unit.kind.layer === "ground" && !unit.kind.supply && !unit.kind.deploys && unit.kind.weapons.length > 0);
    const onFirst = ground.filter((unit) => this.zoneOf.get(unit.id) === 0).length;
    for (const unit of ground) {
      if (!this.zoneOf.has(unit.id)) this.zoneOf.set(unit.id, onFirst < Math.ceil(ground.length * MAIN_SHARE) ? 0 : 1);
    }
    const seen = this.game.sees(side);
    const enemies = this.game.units.filter((unit) => unit.side !== side && seen.has(unit.id));
    const westMass = enemies.length ? centroid(enemies) : null;
    for (const unit of mine) {
      if (unit.kind.jet) {
        if (westMass && !unit.withdrawing) this.goal(unit, westMass, true);
        continue;
      }
      // carriers let their squads off at their zone
      const zone = this.zoneOf.get(unit.id) === 1 ? second : first;
      if (unit.kind.seats > 0 && this.game.units.some((rider) => rider.hold?.host.id === unit.id) && near(unit, zone.center, 150)) {
        this.send({ kind: "unload", units: [unit.id], goal: zone.center });
        continue;
      }
      if (unit.kind.layer === "lowAir") {
        this.goal(unit, westMass ?? zone.center, true);
        continue;
      }
      if (unit.kind.deploys) {
        // artillery: within its reach of the zone, then set up
        const reach = Math.max(...unit.kind.weapons.map((weapon) => weapon.rangeM), 0);
        const entry = this.game.entryOf(side);
        const back = towards(zone.center, entry, Math.min(reach * 0.7, Math.hypot(zone.center[0] - entry[0], zone.center[1] - entry[1])));
        if (near(unit, back, 40)) {
          if (!unit.deployed && unit.moving === false) this.send({ kind: "set_deployment", units: [unit.id], deployed: true });
        } else this.goal(unit, back, false);
        continue;
      }
      if (unit.kind.supply || unit.kind.weapons.every((weapon) => weapon.ground === false)) {
        // support follows the army, a little behind
        const army = ground.length ? centroid(ground) : zone.center;
        this.goal(unit, towards(army, this.game.entryOf(side), 150), false);
        continue;
      }
      this.goal(unit, zone.center, true);
    }
  }

  private goal(unit: LiteSimUnit, point: readonly number[], attack: boolean): void {
    const spread: [number, number] = [point[0]! + ((unit.id * 37) % 60) - 30, point[1]! + ((unit.id * 53) % 60) - 30];
    if (unit.goal && Math.hypot(unit.goal[0] - spread[0], unit.goal[1] - spread[1]) < 30) return;
    if (!unit.goal && near(unit, spread, 30)) return;
    this.send({ kind: attack ? "attack_move" : "move", units: [unit.id], goal: spread });
  }
}

const near = (unit: LiteSimUnit, point: readonly number[], metres: number) => Math.hypot(unit.x - point[0]!, unit.y - point[1]!) <= metres;

const centroid = (units: readonly LiteSimUnit[]): [number, number] => [units.reduce((sum, unit) => sum + unit.x, 0) / units.length, units.reduce((sum, unit) => sum + unit.y, 0) / units.length];

/** `metres` from `from` along the way to `to`. */
function towards(from: readonly number[], to: readonly number[], metres: number): [number, number] {
  const dx = to[0]! - from[0]!;
  const dy = to[1]! - from[1]!;
  const d = Math.hypot(dx, dy) || 1;
  return [from[0]! + (dx / d) * metres, from[1]! + (dy / d) * metres];
}
