import type { CommanderDecision, CommanderOrder, Point } from "@/schemas/armata/orders";
import type { Commander, DecisionInput } from "@/lib/armata/commanders/types";
import { distance, type BattleContext, type Situation } from "@/lib/armata/situation";

/**
 * The scripted baseline: a few lines of doctrine, no model. It buys a rotating mix of infantry, vehicles and
 * recon with what it has, sends everything idle to the nearest objective the side doesn't hold, and lets
 * units fight on their own. It's what a tiny net has to beat, and it keeps the worker testable without Claude.
 */

const ROTATION = ["inf", "veh", "inf", "rec", "veh", "sup"];
const MAX_PURCHASES = 4;

interface Buy {
  variant: string;
  carrier: string | null;
  cost: number;
  category: string | null;
}

function catalogue(context: BattleContext, situation: Situation): Buy[] {
  if (situation.offered) {
    return situation.offered.map((offer) => {
      const unit = context.units[offer.kind];
      const carrier = offer.carrier ? context.units[offer.carrier] : undefined;
      return {
        variant: offer.kind,
        carrier: offer.carrier,
        cost: (unit?.cost ?? 0) + (carrier?.cost ?? 0),
        category: unit?.category ?? null,
      };
    });
  }
  return context.shop.map((item) => ({ variant: item.key, carrier: null, cost: item.cost, category: item.category }));
}

/** The objective to push for: the nearest (from our entry) that we don't hold; else the nearest contested one. */
export function targetObjective(situation: Situation): Point | null {
  const byDistance = [...situation.objectives].sort((a, b) => a.fromHome - b.fromHome);
  return (byDistance.find((objective) => objective.owner !== "us") ?? byDistance.find((objective) => objective.contested))?.at ?? null;
}

export function scriptedDecision(context: BattleContext, situation: Situation, purchasesSoFar: number): CommanderDecision {
  const orders: CommanderOrder[] = [];
  const reasons: string[] = [];
  if (situation.result || situation.phase === "finished") {
    return { plan: "The battle is over.", rationale: "Nothing left to order.", orders, reply: "" };
  }

  const goal = targetObjective(situation) ?? context.enemyHome ?? context.home;

  const wallet = situation.wallet;
  if (wallet) {
    let credits = wallet.credits;
    let fielded = (wallet.units ?? situation.own.length) + wallet.pending.length;
    const cap = wallet.cap ?? Infinity;
    const options = catalogue(context, situation).sort((a, b) => a.cost - b.cost);
    const bought: string[] = [];
    for (let slot = 0; slot < MAX_PURCHASES && fielded < cap; slot++) {
      const wanted = ROTATION[(purchasesSoFar + slot) % ROTATION.length];
      const pick = options.find((option) => option.category === wanted && option.cost <= credits) ?? options.find((option) => option.cost <= credits);
      if (!pick || pick.cost <= 0) break;
      orders.push({ kind: "confirm_purchase", variant: pick.variant, carrier: pick.carrier, destination: goal });
      credits -= pick.cost;
      fielded += 1;
      bought.push(context.units[pick.variant]?.name ?? pick.variant);
    }
    if (bought.length) reasons.push(`buying ${bought.join(", ")}`);
  }

  const idle = situation.own.filter((unit) => unit.state === "idle" && !unit.order && !unit.inside && distance(unit.at, goal) > 60);
  if (idle.length && situation.phase !== "preparation") {
    orders.push({ kind: "attack_move", units: idle.map((unit) => unit.id), goal });
    reasons.push(`sending ${idle.length} idle unit${idle.length === 1 ? "" : "s"} to [${goal.join(", ")}]`);
  }

  return {
    plan: `Take the objectives nearest our entry first, then push on; keep buying a mix as credits come in.`,
    rationale: reasons.length ? `${reasons.join("; ")}.` : "Holding: nothing idle and nothing affordable.",
    orders,
    reply: "",
  };
}

export const SCRIPTED_REPLY = "I'm the scripted baseline: I can't read instructions. Switch this AI to Claude on the Agents page to command it.";

export class ScriptedCommander implements Commander {
  readonly kind = "scripted" as const;
  readonly model = null;
  private purchases = 0;

  async decide({ context, situation, instructions }: DecisionInput): Promise<CommanderDecision> {
    const decision = scriptedDecision(context, situation, this.purchases);
    // a few lines of doctrine can't read: say so, rather than leave the person waiting for an answer
    if (instructions.some((instruction) => instruction.fresh)) decision.reply = SCRIPTED_REPLY;
    this.purchases += decision.orders.filter((order) => order.kind === "confirm_purchase").length;
    return decision;
  }
}
