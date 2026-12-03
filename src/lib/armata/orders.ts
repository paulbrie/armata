import type { CommandAck, CommanderOrder, WireOrder } from "@/schemas/armata/orders";
import type { OrderOutcome } from "@/schemas/entities/agent";
import type { BattleContext } from "@/lib/armata/situation";
import type { SendResult } from "@/lib/armata/battle";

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
      wire.direction = "forward";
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

/** A short readable label: "Buy M2A4 Bradley → (980, 760)", "Attack-move #3, #5 → (480, 300)". */
export function labelOrder(order: CommanderOrder, context: Pick<BattleContext, "units"> | null): string {
  const name = (kind: string) => context?.units[kind]?.name ?? kind;
  const units = "units" in order ? order.units.map((id) => `#${id}`).join(", ") : "";
  switch (order.kind) {
    case "confirm_purchase":
      return `Buy ${name(order.variant)}${order.carrier ? ` aboard ${name(order.carrier)}` : ""} → ${at(order.destination)}`;
    case "ready":
      return "Ready: end preparation";
    case "move":
      return `Move ${units} → ${at(order.goal)}${order.route === "shortest" ? " (shortest)" : ""}`;
    case "attack_move":
      return `Attack-move ${units} → ${at(order.goal)}`;
    case "patrol":
      return `Patrol ${units} → ${at(order.goal)}`;
    case "attack": {
      const target = order.target;
      const what =
        target.kind === "identified" ? `enemy #${target.id}` : target.kind === "contact" ? `contact #${target.id}` : `ground ${at(target.point)}`;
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
      return `Board carrier #${order.carrier}: ${units}`;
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

function reasonOf(error: CommandAck["error"]): string | null {
  if (!error) return null;
  const extra = Object.entries(error)
    .filter(([key]) => key !== "reason")
    .map(([key, value]) => `${key} ${String(value)}`)
    .join(", ");
  return extra ? `${error.reason} (${extra})` : error.reason;
}

/** Pairs each order with its acknowledgement for the feed. */
export function orderOutcomes(
  orders: CommanderOrder[],
  result: SendResult | null,
  context: Pick<BattleContext, "units"> | null,
): OrderOutcome[] {
  return orders.map((order, index) => {
    const ack = result?.acks[index] ?? null;
    const label = labelOrder(order, context);
    if (!ack) {
      const why = result?.refused.length ? `batch refused: ${result.refused.join(", ")}` : "not sent";
      return { kind: order.kind, label, status: "unsent", error: why, refusedUnits: [] };
    }
    return {
      kind: order.kind,
      label,
      status: ack.error ? "refused" : "admitted",
      error: reasonOf(ack.error),
      refusedUnits: ack.refused.map((refusal) => `${refusal.unit}: ${reasonOf(refusal.reason)}`),
    };
  });
}
