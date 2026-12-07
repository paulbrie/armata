import { BriefingSchema } from "@/schemas/armata/briefing";
import { PlainViewSchema } from "@/schemas/armata/view";
import type { CommanderOrder, WireOrder } from "@/schemas/armata/orders";
import { NetworkFileSchema, type NetworkFile } from "@/schemas/entities/tnn";
import { buildBattleContext, buildSituation, type BattleContext } from "@/lib/armata/situation";
import { toWireOrders } from "@/lib/armata/orders";
import { addReady, startPreparation } from "@/lib/armata/sim/episode";
import { checkNetwork } from "@/lib/armata/tnn/commander";
import { features } from "@/lib/armata/tnn/features";
import { forward } from "@/lib/armata/tnn/net";
import { act, emptyPolicyMemory } from "@/lib/armata/tnn/policy";

/**
 * A tiny net as a player anyone can run (#416): the module `npm run lab:build` bundles into
 * public/tnn/armata-tnn.mjs, for the public /networks page. Armata's own data in, Armata's own orders out, with no
 * server, no I/O and no clock, so the game's developer can seat it beside the built-in AI:
 *
 *   const player = createTnnPlayer({ network, briefing });           // network: the page's JSON file
 *   every player.decideEveryS seconds of battle (and once at the start):
 *     const view = toPlain(...);                                      // the side's view, observation.ts
 *     for (const order of player.decide(view)) battle.accept_order(side, player, JSON.stringify(order), false);
 *
 * It plays as the lab's games do (sim/episode.ts): the same inputs, outputs, orders and `ready` in preparation.
 */

export interface TnnPlayer {
  readonly name: string;
  /** seconds of battle between two decisions (as it was trained) */
  readonly decideEveryS: number;
  /** One decision: our side's whole view (observation.ts `toPlain`) → the orders to send, in order. */
  decide(view: unknown): WireOrder[];
}

export interface TnnPlayerOptions {
  /** a network file (GET /api/public/networks/:id), as parsed JSON */
  network: unknown;
  /** our player's briefing (the battle server's GET /briefing, or the engine's `battle_briefing`) */
  briefing: unknown;
}

export function createTnnPlayer(options: TnnPlayerOptions): TnnPlayer {
  const network: NetworkFile = NetworkFileSchema.parse(options.network);
  const shape = checkNetwork(network);
  const context: BattleContext = buildBattleContext(BriefingSchema.parse(options.briefing));
  const memory = emptyPolicyMemory();
  const preparation = startPreparation();
  let gesture = 0;
  return {
    name: network.name,
    decideEveryS: network.decideEveryS,
    decide(view) {
      const situation = buildSituation(context, PlainViewSchema.parse(view));
      if (situation.result !== null) return [];
      const out = forward(shape, network.weights, features(context, situation, network.inputVersion));
      const orders: CommanderOrder[] = [...act(context, situation, out, memory, network.inputVersion).orders];
      addReady(situation, orders, preparation);
      return toWireOrders(orders, ++gesture);
    },
  };
}

export { NETWORK_FILE_FORMAT } from "@/schemas/entities/tnn";
