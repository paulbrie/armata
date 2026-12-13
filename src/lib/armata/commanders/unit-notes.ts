import type { CommanderDecision, CommanderOrder } from "@/schemas/armata/orders";
import { ANNOTATIONS_MAX, type WatcherNote } from "../annotations";
import type { Situation } from "../situation";

/**
 * #945, what a Claude commander's units are doing, for watchers (armata.game's notes): each unit keeps the label its
 * commander gave it (`labels`: what it's doing and what for), else its latest order in words ("attack T-90M #7", an
 * arrow to it), until it's given another; over our entry, the standing plan. The units ordered or labelled latest
 * first, up to the server's limit. Pure.
 */
export class UnitNotes {
  private readonly units = new Map<number, { text: string; to?: number; seq: number }>();
  private seq = 0;
  private plan = "";

  /** A decision taken: its orders and labels on the units they name. */
  take(decision: CommanderDecision, situation: Pick<Situation, "enemies">): void {
    this.seq += 1;
    this.plan = decision.plan.trim();
    const nameOf = (id: number) => situation.enemies.find((enemy) => enemy.id === id)?.name ?? "enemy";
    for (const order of decision.orders) {
      if (!("units" in order)) continue;
      const said = orderWords(order, nameOf);
      if (!said) continue;
      for (const unit of order.units) this.units.set(unit, { ...said, seq: this.seq });
    }
    for (const label of decision.labels ?? []) {
      const text = label.text.trim();
      if (!text) continue;
      const before = this.units.get(label.unit);
      // an attack ordered now keeps its arrow under the label
      this.units.set(label.unit, { text, ...(before?.seq === this.seq && before.to !== undefined ? { to: before.to } : {}), seq: this.seq });
    }
  }

  /** The notes for now: the plan at `home`, then the units still ours. */
  notes(situation: Pick<Situation, "own" | "enemies">, home: readonly number[]): WatcherNote[] {
    const alive = new Set(situation.own.map((unit) => unit.id));
    for (const id of [...this.units.keys()]) if (!alive.has(id)) this.units.delete(id);
    const out: WatcherNote[] = [];
    if (this.plan) out.push({ id: "plan", text: `Plan: ${this.plan}`, at: [home[0]!, home[1]!] });
    const seen = new Set(situation.enemies.map((enemy) => enemy.id));
    const units = [...this.units.entries()].sort((a, b) => b[1].seq - a[1].seq || a[0] - b[0]).slice(0, ANNOTATIONS_MAX - out.length);
    for (const [unit, note] of units) out.push({ id: `unit-${unit}`, text: note.text, unit, ...(note.to !== undefined && seen.has(note.to) ? { to: { unit: note.to } } : {}) });
    return out;
  }
}

/** An order to units, in a few words (null: nothing to show). */
export function orderWords(order: CommanderOrder, nameOf: (enemyId: number) => string): { text: string; to?: number } | null {
  switch (order.kind) {
    case "move":
      return { text: order.direction === "reverse" ? "backing off" : "moving" };
    case "attack_move":
      return { text: "advancing, firing on contact" };
    case "attack":
      return order.target.kind === "identified" ? { text: `attack ${nameOf(order.target.id)} #${order.target.id}`, to: order.target.id } : { text: "firing on an area" };
    case "patrol":
      return { text: "patrolling" };
    case "stop":
      return { text: "holding" };
    case "set_engagement":
      return { text: order.policy === "fire_at_will" ? "weapons free" : "firing only when fired on" };
    case "set_deployment":
      return { text: order.deployed ? "deploying" : "packing up" };
    case "occupy_building":
      return { text: "taking a building" };
    case "exit_building":
      return { text: "leaving a building" };
    case "board":
      return { text: "boarding" };
    case "unload":
      return { text: "unloading" };
    case "pop_smoke":
      return { text: "smoke" };
    case "refund":
      return { text: "withdrawing" };
    default:
      return null;
  }
}
