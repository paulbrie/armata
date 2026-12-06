import type { Commander, DecisionInput } from "@/lib/armata/commanders/types";
import { distance } from "@/lib/armata/situation";
import type { CommanderDecision, CommanderOrder } from "@/schemas/armata/orders";
import { NEAR_M } from "@/lib/armata/tnn/features";

/**
 * A what-if for a test or a watch (#416): hold one objective with everything. The hard tests' losses while far
 * ahead on points (H.16 on 121: 209–36, on 111: 200–93) were red taking all three objectives at once (an instant
 * win) from an army of 3–7 spread over two, against 12–23. With a rule, the network decides as always (buying,
 * the objectives' shares); when the rule fires and we hold an objective, its moves give way: every unit goes to
 * one held objective (the anchor), and purchases arrive there. Red needs all three to win at once: one held in
 * strength denies it. A fixed rule first: if it pays, a network output has something to learn.
 */
export interface HoldRule {
  /** hold when the enemies and contacts we see are at least this many times our units (absent: never by numbers) */
  ratio?: number;
  /** hold when we lead by at least this many points (absent: never by the lead) */
  lead?: number;
}

/** Units this close to the anchor are left where they are. */
export const AT_ANCHOR_M = 100;

/** How a rule reads in a network's name: "hold ×1.5", "hold +100", "hold ×1.5/+150". */
export function holdLabel(rule: HoldRule): string {
  const parts = [rule.ratio !== undefined ? `×${rule.ratio}` : null, rule.lead !== undefined ? `+${rule.lead}` : null].filter(Boolean);
  return `hold ${parts.join("/")}`;
}

/** Whether the rule fires now: its trigger, and an objective of ours to hold. */
export function holdFires(rule: HoldRule, input: DecisionInput): boolean {
  const { situation } = input;
  if (situation.phase !== "active" || !situation.objectives.some((objective) => objective.owner === "us")) return false;
  const mobile = situation.own.filter((unit) => !unit.inside).length;
  const seen = situation.enemies.length + situation.contacts.length;
  const scores = situation.scores ?? { us: 0, them: 0 };
  const outnumbered = rule.ratio !== undefined && seen >= rule.ratio * Math.max(1, mobile);
  const ahead = rule.lead !== undefined && scores.us - scores.them >= rule.lead;
  return outnumbered || ahead;
}

/** The commander with the rule on top. */
export function withHold(inner: Commander, rule: HoldRule): Commander {
  // the objective held, kept while still ours (so the army doesn't swing between two)
  let anchorId: string | null = null;
  let lastTick = -1;
  return {
    kind: inner.kind,
    model: inner.model,
    async decide(input: DecisionInput, signal?: AbortSignal): Promise<CommanderDecision> {
      const { situation } = input;
      if (situation.tick < lastTick) anchorId = null; // another battle
      lastTick = situation.tick;
      const decision = await inner.decide(input, signal);
      if (!holdFires(rule, input)) {
        anchorId = null;
        return decision;
      }
      const mobile = situation.own.filter((unit) => !unit.inside);
      const held = situation.objectives.filter((objective) => objective.owner === "us");
      // else the held one with most of our units near, then the nearest our entry
      const near = (at: readonly number[]) => mobile.filter((unit) => distance(unit.at, at) <= NEAR_M).length;
      const anchor =
        held.find((objective) => objective.id === anchorId) ??
        [...held].sort((a, b) => near(b.at) - near(a.at) || a.fromHome - b.fromHome || a.id.localeCompare(b.id))[0]!;
      anchorId = anchor.id;

      const orders: CommanderOrder[] = [];
      for (const order of decision.orders) {
        if (order.kind === "move" || order.kind === "attack_move") continue; // the network's moves give way
        orders.push(order.kind === "confirm_purchase" ? { ...order, destination: anchor.at } : order);
      }
      const away = mobile.filter((unit) => distance(unit.at, anchor.at) > AT_ANCHOR_M).map((unit) => unit.id);
      if (away.length) orders.push({ kind: "attack_move", units: away, goal: anchor.at });
      const scores = situation.scores ?? { us: 0, them: 0 };
      return {
        ...decision,
        orders,
        rationale: `${decision.rationale} · ${holdLabel(rule)}: all to ${anchor.id} (${mobile.length} units, ${situation.enemies.length + situation.contacts.length} enemies seen, lead ${scores.us - scores.them})`.slice(-1200),
      };
    },
  };
}
