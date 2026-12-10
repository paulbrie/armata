import type { CommanderOrder } from "@/schemas/armata/orders";
import type { PlainView } from "@/schemas/armata/view";
import type { LiveState, OrderOutcome } from "@/schemas/entities/agent";
import { frameOf, type FrameTarget } from "@/lib/armata/sim/frames";
import { buildSituation, distance, type BattleContext, type Situation } from "@/lib/armata/situation";

/**
 * An agent's battle as it stands (the Commander extension's Army tab: to tune the agents), built from its side's
 * view and what the runner saw it do: its money (credits, income, spent and received), each of its units (health,
 * soldiers, ammunition, state, order, what it aims at, its zone), the units it has lost, the enemy it has identified,
 * the zones, its orders and the game's answers, its decisions. Pure: the runner looks every so often and writes
 * `state()` (`battles.live`).
 */

/** a unit missing from our view this many looks in a row is gone */
const GONE_LOOKS = 2;
/** units this near an objective's centre are at it (as the commander's "near") */
const NEAR_M = 200;
const REASONS = 8;

interface Seen {
  kind: string;
  sinceS: number;
  missing: number;
  withdrawing: boolean;
}

export class LiveTracker {
  private readonly mostRounds = new Map<string, number>();
  private readonly own = new Map<number, Seen>();
  private readonly gone: LiveState["gone"] = [];
  private readonly enemiesSeen = new Set<number>();
  private start: number | null = null;
  /** when the fighting started (the preparation can end early: both sides ready) */
  private fightS: number | null = null;
  private spent = 0;
  private readonly bought = new Map<string, { count: number; credits: number }>();
  private readonly orders = { sent: 0, admitted: 0, refused: 0, unsent: 0, unitsRefused: 0 };
  private readonly reasons = new Map<string, number>();
  private readonly byKind = new Map<string, number>();
  private readonly decisions = { count: 0, failed: 0, totalMs: 0, lastMs: null as number | null, atS: null as number | null };
  private last: { situation: Situation; view: PlainView; raw: unknown } | null = null;

  constructor(private readonly context: BattleContext) {}

  /** A look at our side's view: who's on the field, who's gone. */
  look(view: PlainView, raw: unknown): void {
    const situation = buildSituation(this.context, view);
    const timeS = situation.timeS;
    if (this.start === null && situation.wallet) this.start = situation.wallet.credits;
    if (this.fightS === null && situation.phase !== "preparation") this.fightS = timeS;
    const mine = view.own.filter((unit) => unit.owner === null || unit.owner === this.context.me.index);
    const present = new Set<number>();
    for (const unit of mine) {
      present.add(unit.id);
      const seen = this.own.get(unit.id);
      if (seen) {
        seen.missing = 0;
        seen.withdrawing = !!unit.withdrawing;
      } else this.own.set(unit.id, { kind: unit.kind, sinceS: timeS, missing: 0, withdrawing: !!unit.withdrawing });
    }
    for (const [id, seen] of this.own) {
      if (present.has(id)) continue;
      seen.missing += 1;
      if (seen.missing < GONE_LOOKS) continue;
      this.own.delete(id);
      // (on the fighting's clock, as the live view's time)
      const atS = this.fightS === null ? 0 : Math.max(0, timeS - this.fightS);
      this.gone.push({ id, name: this.nameOf(seen.kind), cost: this.costOf(seen.kind), atS: Math.round(atS), how: seen.withdrawing ? "left" : "lost" });
    }
    for (const enemy of situation.enemies) this.enemiesSeen.add(enemy.id);
    this.last = { situation, view, raw };
  }

  /** A decision's orders and what the game made of them (in the orders' order), how long it took, whether it failed. */
  decided(orders: readonly CommanderOrder[], outcomes: readonly OrderOutcome[], { ms, failed, timeS }: { ms: number; failed: boolean; timeS: number }): void {
    this.decisions.count += 1;
    if (failed) this.decisions.failed += 1;
    this.decisions.totalMs += ms;
    this.decisions.lastMs = ms;
    this.decisions.atS = timeS;
    outcomes.forEach((outcome, index) => {
      this.orders.sent += 1;
      this.byKind.set(outcome.kind, (this.byKind.get(outcome.kind) ?? 0) + 1);
      if (outcome.status === "admitted") this.orders.admitted += 1;
      else if (outcome.status === "refused") this.orders.refused += 1;
      else this.orders.unsent += 1;
      if (outcome.status !== "admitted" && outcome.error) this.reason(outcome.error);
      this.orders.unitsRefused += outcome.refusedUnits.length;
      // "37: destroyed" → "destroyed"
      for (const unit of outcome.refusedUnits) this.reason(unit.replace(/^[^:]*:\s*/, ""));
      const order = orders[index];
      if (outcome.status === "admitted" && order?.kind === "confirm_purchase") {
        const credits = (this.costOf(order.variant) ?? 0) + (order.carrier ? (this.costOf(order.carrier) ?? 0) : 0);
        this.spent += credits;
        const entry = this.bought.get(order.variant) ?? { count: 0, credits: 0 };
        entry.count += 1;
        entry.credits += credits;
        this.bought.set(order.variant, entry);
      }
    });
  }

  private reason(text: string): void {
    const key = text.slice(0, 120);
    this.reasons.set(key, (this.reasons.get(key) ?? 0) + 1);
  }

  private nameOf(kind: string): string {
    return this.context.units[kind]?.name ?? kind;
  }

  private costOf(kind: string): number | null {
    return this.context.units[kind]?.cost ?? null;
  }

  /** The battle as it stands at the last look (null: none yet); `commander`: its own state in words. */
  state(commander: string[] = []): LiveState | null {
    if (!this.last) return null;
    const { situation, view, raw } = this.last;
    const side = this.context.me.side;
    const frame = frameOf(this.context, [{ side, view, raw }], this.mostRounds);
    const frameUnits = new Map(frame.units.filter((unit) => unit.side === side).map((unit) => [unit.id, unit]));
    const enemyNames = new Map(situation.enemies.map((enemy) => [enemy.id, `${enemy.name} ${enemy.id}`]));
    const aimed = (target: FrameTarget) => (target.kind === "unit" ? (enemyNames.get(target.id) ?? `unit ${target.id}`) : target.kind === "contact" ? "a contact" : "the ground");
    const objectives = situation.objectives;
    const radiusOf = (id: string) => this.context.objectives.find((objective) => objective.id === id)?.radius;
    const zoneOf = (at: readonly number[]) => objectives.find((objective) => distance(objective.at, at) <= (radiusOf(objective.id) ?? 50) + 30)?.id;
    const wallet = situation.wallet;
    const start = this.start ?? wallet?.credits ?? 0;
    const fightingS = this.fightS === null ? 0 : Math.max(0, situation.timeS - this.fightS);
    const units = situation.own.map((unit) => {
      const frameUnit = frameUnits.get(unit.id);
      const own = view.own.find((each) => each.id === unit.id);
      const zone = zoneOf(unit.at);
      return {
        id: unit.id,
        kind: unit.kind,
        name: unit.name,
        category: unit.category,
        at: unit.at,
        health: unit.health,
        ...(unit.soldiers ? { soldiers: unit.soldiers } : {}),
        ...(frameUnit?.ammo !== undefined ? { ammo: Math.round(frameUnit.ammo) } : {}),
        state: unit.state,
        ...(unit.order ? { order: unit.order } : {}),
        ...(frameUnit?.targets?.length ? { aiming: frameUnit.targets.map(aimed) } : {}),
        ...(unit.inside ? { inside: unit.inside } : {}),
        ...(unit.suppression ? { suppression: unit.suppression } : {}),
        ...(unit.smoke ? { smoke: unit.smoke } : {}),
        ...(unit.holdingFire ? { holdingFire: true } : {}),
        ...(own?.withdrawing ? { withdrawing: true } : {}),
        ...(zone ? { zone } : {}),
        cost: this.costOf(unit.kind),
        sinceS: Math.round(situation.timeS - (this.own.get(unit.id)?.sinceS ?? situation.timeS)),
      };
    });
    const ourPositions = situation.own.map((unit) => unit.at);
    const enemies = situation.enemies.map((enemy) => {
      const nearest = ourPositions.length ? Math.min(...ourPositions.map((at) => distance(at, enemy.at))) : null;
      return {
        id: enemy.id,
        kind: enemy.kind,
        name: enemy.name,
        category: enemy.category,
        cost: enemy.cost,
        at: enemy.at,
        nearestM: nearest === null ? null : Math.round(nearest),
        ...(enemy.damaged ? { damaged: true } : {}),
        ...(enemy.inBuilding ? { inBuilding: true } : {}),
      };
    });
    const top = (map: Map<string, number>) =>
      [...map]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, REASONS);
    return {
      tick: situation.tick,
      timeS: Math.round(situation.timeS),
      phase: situation.phase,
      fightingS: Math.round(fightingS),
      preparationRemainingS: situation.preparationRemainingS,
      scores: situation.scores,
      result: situation.result,
      money: wallet
        ? {
            credits: wallet.credits,
            incomePerMinute: wallet.incomePerMinute,
            units: wallet.units,
            cap: wallet.cap,
            pending: wallet.pending.map((purchase) => ({ kind: purchase.kind, name: this.nameOf(purchase.kind) })),
            start,
            spent: this.spent,
            received: Math.max(0, Math.round(wallet.credits - start + this.spent)),
          }
        : null,
      bought: [...this.bought]
        .map(([kind, entry]) => ({ kind, name: this.nameOf(kind), ...entry }))
        .sort((a, b) => b.credits - a.credits || a.name.localeCompare(b.name)),
      worth: {
        ours: units.reduce((sum, unit) => sum + (unit.cost ?? 0), 0),
        theirs: enemies.reduce((sum, enemy) => sum + (enemy.cost ?? 0), 0),
      },
      objectives: objectives.map((objective) => ({
        id: objective.id,
        owner: objective.owner,
        capturing: objective.capturing,
        progress: objective.progress,
        contested: objective.contested,
        ours: situation.own.filter((unit) => distance(unit.at, objective.at) <= NEAR_M).length,
        theirs: situation.enemies.filter((enemy) => distance(enemy.at, objective.at) <= NEAR_M).length,
        at: objective.at,
        // (the briefing's radius; 0 when it gives none)
        ...(radiusOf(objective.id) ? { radius: radiusOf(objective.id) } : {}),
      })),
      map: { size: this.context.mapSize, home: this.context.home, enemyHome: this.context.enemyHome },
      units,
      gone: [...this.gone],
      enemies,
      contacts: situation.contacts.length,
      enemiesSeen: this.enemiesSeen.size,
      orders: {
        ...this.orders,
        reasons: top(this.reasons).map(([reason, count]) => ({ reason, count })),
        byKind: top(this.byKind).map(([kind, count]) => ({ kind, count })),
      },
      decisions: {
        count: this.decisions.count,
        failed: this.decisions.failed,
        lastMs: this.decisions.lastMs,
        meanMs: this.decisions.count ? Math.round(this.decisions.totalMs / this.decisions.count) : null,
        sinceS: this.decisions.atS === null ? null : Math.max(0, Math.round(situation.timeS - this.decisions.atS)),
      },
      commander,
    };
  }
}
