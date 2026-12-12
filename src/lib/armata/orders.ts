import type { CommandAck, CommanderOrder, WireOrder } from "@/schemas/armata/orders";
import type { OrderOutcome } from "@/schemas/entities/agent";
import type { BattleContext, Situation } from "@/lib/armata/situation";
import type { SendResult } from "@/lib/armata/battle";

/**
 * A commander's orders on their way to the battle and back: `toWireOrders` gives them the form the battle server
 * takes (what the player module hands to `accept_order`), and the rest names them for people (the feed beside the
 * game: "M1A2 #12 attack-move to (840, 1210)") and pairs each with the server's acknowledgement.
 */

/** The orders whose wire form carries a `gesture` token (docs, "API reference → Orders"). */
const GESTURED = new Set(["move", "attack_move", "patrol", "occupy_building", "board", "unload", "collect"]);

/**
 * A commander's orders as the battle server takes them: a gesture token where the wire wants one, the
 * route a move takes, nulls for optional fields left out. `gesture` should differ per decision.
 */
export function toWireOrders(orders: CommanderOrder[], gesture: number): WireOrder[] {
  return orders.map((order): WireOrder => {
    const wire: WireOrder = { ...order };
    if (GESTURED.has(order.kind)) wire.gesture = gesture;
    if (order.kind === "move") {
      wire.route = order.route ?? "fastest";
      wire.direction = order.direction ?? "forward";
      wire.facing = order.facing ?? null;
    }
    if (order.kind === "unload") {
      wire.route = "fastest";
      wire.goal = order.goal ?? null;
      wire.into = null;
    }
    if (order.kind === "confirm_purchase") {
      wire.carrier = order.carrier ?? null;
      wire.facing = null;
    }
    return wire;
  });
}

const at = (point: readonly number[]) => `(${Math.round(point[0]!)}, ${Math.round(point[1]!)})`;

/** A unit's name by its id ("Rifle Squad"), from what the commander saw; null when it wasn't in view. */
export type UnitNames = (id: number) => string | null;

/** The names of our units and the enemies we identified, as the situation listed them. */
export function unitNamesOf(situation: Pick<Situation, "own" | "enemies"> | null): UnitNames {
  const names = new Map<number, string>();
  for (const unit of situation?.enemies ?? []) names.set(unit.id, unit.name);
  for (const unit of situation?.own ?? []) names.set(unit.id, unit.name);
  return (id) => names.get(id) ?? null;
}

const noNames: UnitNames = () => null;

/** "Rifle Squad #41", or "#41" when its name isn't known. */
export function unitLabel(id: number, names: UnitNames = noNames): string {
  const name = names(id);
  return name ? `${name} #${id}` : `#${id}`;
}

/** "Rifle Squad #99, #106; Javelin Team #102": grouped by name in order of appearance, the ids kept. */
export function unitsLabel(ids: readonly number[], names: UnitNames = noNames): string {
  const groups = new Map<string | null, number[]>();
  for (const id of ids) {
    const name = names(id);
    const group = groups.get(name);
    if (group) group.push(id);
    else groups.set(name, [id]);
  }
  return [...groups]
    .map(([name, group]) => `${name ? `${name} ` : ""}${group.map((id) => `#${id}`).join(", ")}`)
    .join("; ");
}

/**
 * A short readable label: "Buy M2A4 Bradley → (980, 760)", "Attack-move Rifle Squad #3, #5 → (480, 300)".
 * Units are named from `names` (the situation the commander saw), their ids kept.
 */
export function labelOrder(order: CommanderOrder, context: Pick<BattleContext, "units"> | null, names: UnitNames = noNames): string {
  const name = (kind: string) => context?.units[kind]?.name ?? kind;
  const units = "units" in order ? unitsLabel(order.units, names) : "";
  switch (order.kind) {
    case "confirm_purchase":
      return `Buy ${name(order.variant)}${order.carrier ? ` aboard ${name(order.carrier)}` : ""} → ${at(order.destination)}`;
    case "ready":
      return "Ready: end preparation";
    case "move":
      return `${order.direction === "reverse" ? "Reverse" : "Move"} ${units} → ${at(order.goal)}${order.route === "shortest" ? " (shortest)" : ""}`;
    case "attack_move":
      return `Attack-move ${units} → ${at(order.goal)}`;
    case "patrol":
      return `Patrol ${units} → ${at(order.goal)}`;
    case "attack": {
      const target = order.target;
      const what =
        target.kind === "identified"
          ? `enemy ${unitLabel(target.id, names)}`
          : target.kind === "contact"
            ? `contact #${target.id}`
            : `ground ${at(target.point)}`;
      return `Attack ${what} with ${units}`;
    }
    case "stop":
      return `Stop ${units}`;
    case "set_engagement":
      return `${order.policy === "fire_at_will" ? "Fire at will" : "Hold fire"}: ${units}`;
    case "set_deployment":
      return `${order.deployed ? "Deploy" : "Pack up"} ${units}`;
    case "occupy_building":
      return `Garrison building ${order.building} with ${units}`;
    case "exit_building":
      return `Leave building: ${units}`;
    case "board":
      return `Board carrier ${unitLabel(order.carrier, names)}: ${units}`;
    case "unload":
      return `Unload ${units}${order.goal ? ` at ${at(order.goal)}` : " in place"}`;
    case "pop_smoke":
      return `Smoke: ${units}`;
    case "refund":
      return `Send home (refund) ${units}`;
    case "cancel_pending":
      return `Cancel purchase #${order.purchase}`;
    case "note":
      return `Note to side: “${order.text}”`;
  }
}

/** The ack's reason and its details; a unit id among them is named ("destroyed (unit Rifle Squad #41)"). */
function reasonOf(error: CommandAck["error"], names: UnitNames, about?: number): string | null {
  if (!error) return null;
  const extra = Object.entries(error)
    // a unit's own refusal names the unit already
    .filter(([key, value]) => key !== "reason" && !(key === "unit" && value === about))
    .map(([key, value]) => `${key} ${(key === "unit" || key === "carrier") && typeof value === "number" ? unitLabel(value, names) : String(value)}`)
    .join(", ");
  return extra ? `${error.reason} (${extra})` : error.reason;
}

/** Pairs each order with its acknowledgement for the feed. */
export function orderOutcomes(
  orders: CommanderOrder[],
  result: SendResult | null,
  context: Pick<BattleContext, "units"> | null,
  names: UnitNames = noNames,
): OrderOutcome[] {
  return orders.map((order, index) => {
    const ack = result?.acks[index] ?? null;
    const label = labelOrder(order, context, names);
    if (!ack) {
      const why = result?.refused.length ? `batch refused: ${result.refused.join(", ")}` : "not sent";
      return { kind: order.kind, label, status: "unsent", error: why, refusedUnits: [] };
    }
    return {
      kind: order.kind,
      label,
      status: ack.error ? "refused" : "admitted",
      error: reasonOf(ack.error, names),
      refusedUnits: ack.refused.map((refusal) => `${unitLabel(refusal.unit, names)}: ${reasonOf(refusal.reason, names, refusal.unit)}`),
    };
  });
}
