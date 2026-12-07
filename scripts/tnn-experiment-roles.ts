/**
 * #416 experiment: does it pay to move units by their role? A kept network decides as always (the buying and
 * each objective's share of the army); then each unit's goal is moved by its role: recon ahead of its objective
 * (towards the enemy), artillery and air defence behind it (towards home), the rest as the net sent them.
 * Fixed rules first: if they change the results, small nets per role have something to learn.
 *
 *   npx tsx --conditions=react-server --env-file-if-exists=.env scripts/tnn-experiment-roles.ts <networkId> <seeds> [--variants a,b]
 *
 * Plays real games (~300 MB per worker thread): run it on your own machine, not on the shared server.
 */
import { isMainThread } from "node:worker_threads";
import type { Commander, DecisionInput } from "@/lib/armata/commanders/types";
import type { CommanderDecision, CommanderOrder } from "@/schemas/armata/orders";
import type { Point } from "@/schemas/armata/orders";

/** metres along the line home → the unit's goal: + beyond it (towards the enemy), − short of it (towards home) */
export interface RoleRules {
  offsets: Partial<Record<string, number>>;
  /** roles that only move (no attack-move): they stop to shoot on the way otherwise */
  moveOnly?: string[];
}

export interface RolesOptions {
  network: { name: string; hidden: number; weights: number[]; version: number };
  rules: RoleRules;
}

/** A unit's role for these rules: the first of its template's roles that has a rule, else "other". */
const roleOf = (input: DecisionInput, kind: string, rules: RoleRules) => {
  const roles = input.context.units[kind]?.roles ?? [];
  return roles.find((role) => role in rules.offsets || rules.moveOnly?.includes(role)) ?? "other";
};

function shifted(goal: Point, home: Point, metres: number): Point {
  const dx = goal[0] - home[0];
  const dy = goal[1] - home[1];
  const length = Math.hypot(dx, dy) || 1;
  // never behind our own entry
  const along = Math.max(-length + 30, metres);
  return [Math.round(goal[0] + (dx / length) * along), Math.round(goal[1] + (dy / length) * along)];
}

export function makeCommander(options: RolesOptions): Commander {
  // required lazily: this module is imported by the worker thread, which has the app's aliases
  let inner: Commander | null = null;
  const stats = { reassigned: 0 };
  return {
    kind: "tnn",
    model: `${options.network.name} + roles`,
    async decide(input: DecisionInput): Promise<CommanderDecision> {
      if (!inner) {
        const { TnnCommander } = await import("@/lib/armata/tnn/commander");
        inner = new TnnCommander({ name: options.network.name, hidden: options.network.hidden, weights: options.network.weights, inputVersion: options.network.version });
      }
      const decision = await inner.decide(input);
      const kinds = new Map(input.situation.own.map((unit) => [unit.id, unit.kind]));
      const home = input.context.home;
      const orders: CommanderOrder[] = [];
      for (const order of decision.orders) {
        if (order.kind !== "move" && order.kind !== "attack_move") {
          orders.push(order);
          continue;
        }
        const byRole = new Map<string, number[]>();
        for (const id of order.units) {
          const role = roleOf(input, kinds.get(id) ?? "", options.rules);
          byRole.set(role, [...(byRole.get(role) ?? []), id]);
        }
        for (const [role, units] of byRole) {
          const offset = options.rules.offsets[role] ?? 0;
          const kind: "move" | "attack_move" = options.rules.moveOnly?.includes(role) ? "move" : order.kind;
          if (offset || kind !== order.kind) stats.reassigned += units.length;
          orders.push({ ...order, kind, units, goal: offset ? shifted(order.goal, home, offset) : order.goal });
        }
      }
      return { ...decision, orders };
    },
    // (the sim runner asks for this after the game)
    report: () => stats,
  } as Commander & { report: () => unknown };
}

// ---------------------------------------------------------------- the experiment

export const VARIANTS: Record<string, RoleRules> = {
  none: { offsets: {} },
  scoutsAhead: { offsets: { recon: 150 } },
  artyBack: { offsets: { artillery: -350 }, moveOnly: ["artillery"] },
  aaBack: { offsets: { air_defense: -150 } },
  roles: { offsets: { recon: 150, artillery: -350, air_defense: -150 }, moveOnly: ["artillery"] },
  rolesFar: { offsets: { recon: 300, artillery: -600, air_defense: -250, logistics: -400 }, moveOnly: ["artillery", "logistics"] },
};

async function main() {
  const { simPool, loadNetworks, playOn, tally, line } = await import("./tnn-node-sim");
  const args = process.argv.slice(2);
  const named = Object.fromEntries(args.flatMap((arg, index) => (arg.startsWith("--") ? [[arg.slice(2), args[index + 1]]] : [])));
  const [networkId, seedList] = args.filter((arg, index) => !arg.startsWith("--") && !args[index - 1]?.startsWith("--"));
  const [net] = await loadNetworks([networkId!]);
  const seeds = seedList!.split(",");
  const variants = (named.variants ?? Object.keys(VARIANTS).join(",")).split(",");
  const pool = await simPool(Number(named.workers ?? 10));
  try {
    for (const name of variants) {
      const started = Date.now();
      const games = await playOn(pool, seeds, {
        difficulty: named.difficulty ?? "hard",
        maxS: Number(named.maxS ?? 2400),
        decideEveryS: 20,
        commander: {
          kind: "module",
          module: "scripts/tnn-experiment-roles.ts",
          options: { network: { name: net!.name, hidden: net!.hidden, weights: net!.weights, version: Number(named.version ?? net!.version) }, rules: VARIANTS[name]! },
        },
      });
      const score = tally(games);
      console.log(`${name}: ${score.won} won, ${score.lost} lost, ${score.open} open of ${games.length}, lead ${score.lead.toFixed(1)} (${Math.round((Date.now() - started) / 1000)} s)`);
      console.log("  " + games.map(line).join("  "));
    }
  } finally {
    await pool.close();
  }
}

if (isMainThread && process.argv[1]?.endsWith("tnn-experiment-roles.ts")) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
