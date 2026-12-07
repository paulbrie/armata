import type { WireOrder } from "@/schemas/armata/orders";
import type { SimSettings, SimTickResult } from "@/schemas/armata/sim";
import type { BattleContext } from "@/lib/armata/situation";

/**
 * A battle simulation an episode can be played on, whatever runs it: `armata` the command line (cli.ts, the
 * documented one), or later an in-memory engine (a browser worker). Pure interfaces: nothing here touches
 * node: modules, so the episode, the networks and the trainer's evolution run anywhere.
 */

/** A map ready to play on: our side's context (from its briefing), and who we are in it. */
export interface MapInfo {
  key: string;
  context: BattleContext;
  player: string;
  side: string;
}

/** One game being played: look at it, or give orders and run it on. */
export interface SimGame {
  /**
   * run `ticks` ticks after admitting the orders (orders need at least 1), then the side's view; an order's `side`:
   * another side's player's (a duel, #416: both sides commanded here), else the game's own side
   */
  step(orders: { player: string; order: WireOrder; side?: string }[], ticks: number, signal?: AbortSignal): Promise<SimTickResult>;
  /** the side's view as it stands, no tick run */
  look(signal?: AbortSignal): Promise<SimTickResult>;
}

export interface SimBackend {
  /** a map (made once, then cached by the backend) */
  prepare(settings: SimSettings, options?: { side?: string; signal?: AbortSignal }): Promise<MapInfo>;
  /** a fresh game on the map at tick 0; `slot` tells concurrent games apart */
  open(map: MapInfo, slot: number): Promise<SimGame>;
}
