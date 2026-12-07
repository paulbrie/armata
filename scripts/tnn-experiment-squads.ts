/**
 * #416 experiment: a group of tiny nets instead of one. The "general" (a kept network, frozen) decides as always:
 * what to buy, each objective's share of the army. Then one small net per role (scouts, armour, infantry, fires,
 * air defence, supply, helicopters) places each of its units around the goal the general gave it, from what that
 * unit sees: how far ahead of or behind the goal to stand, and whether to fight on the way (attack-move) or not.
 * A role net's weights are shared by all units of the role.
 *
 * The role nets start at zero output weights: the group then plays exactly as the general alone (the baseline),
 * and the evolution (es.ts, the same as the lab's) only adds what helps. Games: this machine's engine
 * (scripts/tnn-node-sim.ts), so no /lab tab is needed.
 *
 *   npx tsx --conditions=react-server --env-file-if-exists=.env scripts/tnn-experiment-squads.ts train <generalId> \
 *       --pool <seeds> --exam <seeds> --test <seeds> [--gens 12] [--pop 12] [--maps 8] [--sigma 0.1] [--lr 0.03] [--out file]
 *   … test <generalId> <stateFile> <seeds>
 *
 * Plays real games (~300 MB per worker thread): run it on your own machine, not on the shared server.
 */
import { readFile, writeFile } from "node:fs/promises";
import { isMainThread } from "node:worker_threads";
import type { Commander, DecisionInput } from "@/lib/armata/commanders/types";
import type { CommanderDecision, CommanderOrder } from "@/schemas/armata/orders";
import type { OwnSummary } from "@/lib/armata/situation";
import type { Point } from "@/schemas/armata/orders";

export const ROLES = ["scout", "armour", "infantry", "fires", "airDefence", "supply", "heli"] as const;
type Role = (typeof ROLES)[number];
export const ROLE_INPUTS = [
  "health",
  "to goal (km)",
  "nearest enemy (km)",
  "enemies within 500 m",
  "friends within 300 m",
  "goal held (us 1, them −1)",
  "enemy nearest the goal (km)",
  "time (30 min)",
  "lead (200)",
  "our units (30)",
] as const;
export const ROLE_OUTPUTS = ["ahead (±400 m)", "move only (>0.5) / attack-move (<−0.5)"] as const;
export const ROLE_HIDDEN = 4;
const I = ROLE_INPUTS.length;
const O = ROLE_OUTPUTS.length;
/** weights of one role net: inputs → hidden (with biases) → outputs (with biases) */
export const ROLE_WEIGHTS = I * ROLE_HIDDEN + ROLE_HIDDEN + ROLE_HIDDEN * O + O;
export const SQUAD_WEIGHTS = ROLE_WEIGHTS * ROLES.length;
/** In joint training, the role nets' weights move this many times more than the general's for the same sigma. */
const JOINT_SCALE = 2;

/** The role nets' starting weights: small random hidden layers, zero outputs (so the group plays as the general). */
export function startSquadWeights(seed: number): number[] {
  let x = seed >>> 0 || 1;
  const rnd = () => ((x = (x * 1664525 + 1013904223) >>> 0) / 0x100000000) * 2 - 1;
  const one = () => [...Array.from({ length: I * ROLE_HIDDEN + ROLE_HIDDEN }, () => rnd() * 0.5), ...new Array(ROLE_HIDDEN * O + O).fill(0)];
  return ROLES.flatMap(() => one());
}

function roleNet(weights: readonly number[], role: number, x: readonly number[]): number[] {
  const base = role * ROLE_WEIGHTS;
  const hidden: number[] = [];
  for (let h = 0; h < ROLE_HIDDEN; h++) {
    let sum = weights[base + I * ROLE_HIDDEN + h]!;
    for (let i = 0; i < I; i++) sum += weights[base + h * I + i]! * x[i]!;
    hidden.push(Math.tanh(sum));
  }
  const out: number[] = [];
  const ob = base + I * ROLE_HIDDEN + ROLE_HIDDEN;
  for (let o = 0; o < O; o++) {
    let sum = weights[ob + ROLE_HIDDEN * O + o]!;
    for (let h = 0; h < ROLE_HIDDEN; h++) sum += weights[ob + o * ROLE_HIDDEN + h]! * hidden[h]!;
    out.push(sum);
  }
  return out;
}

function roleOf(input: DecisionInput, unit: OwnSummary): Role | null {
  const info = input.context.units[unit.kind];
  const roles = info?.roles ?? [];
  const category = unit.category ?? info?.category ?? null;
  if (category === "air") return null; // jets fly their own missions
  if (roles.includes("artillery")) return "fires";
  if (roles.includes("air_defense")) return "airDefence";
  if (roles.includes("logistics")) return "supply";
  if (category === "rec") return "scout";
  if (category === "veh") return "armour";
  if (category === "inf") return "infantry";
  if (category === "hel") return "heli";
  return null;
}

const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

function shifted(goal: Point, home: Point, metres: number): Point {
  const dx = goal[0] - home[0];
  const dy = goal[1] - home[1];
  const length = Math.hypot(dx, dy) || 1;
  const along = Math.max(-length + 30, metres);
  return [Math.round(goal[0] + (dx / length) * along), Math.round(goal[1] + (dy / length) * along)];
}

export interface SquadOptions {
  general: { name: string; hidden: number; weights: number[]; version: number };
  squad: number[];
}

export function makeCommander(options: SquadOptions): Commander {
  let general: Commander | null = null;
  /** each unit's goal from the general, and what we last ordered it */
  const goals = new Map<number, { goal: Point; attack: boolean }>();
  const ordered = new Map<number, { at: Point; kind: string }>();
  const stats = { moved: 0, orders: 0, byRole: {} as Record<string, number[]> };
  return {
    kind: "tnn",
    model: `${options.general.name} + squads`,
    async decide(input: DecisionInput): Promise<CommanderDecision> {
      if (!general) {
        const { TnnCommander } = await import("@/lib/armata/tnn/commander");
        general = new TnnCommander({ name: options.general.name, hidden: options.general.hidden, weights: options.general.weights, inputVersion: options.general.version });
      }
      const decision = await general.decide(input);
      const { situation, context } = input;
      const others: CommanderOrder[] = [];
      for (const order of decision.orders) {
        if (order.kind === "move" || order.kind === "attack_move") {
          for (const id of order.units) {
            goals.set(id, { goal: order.goal, attack: order.kind === "attack_move" });
            ordered.delete(id); // the general sent it again: our placement goes out afresh
          }
        } else others.push(order);
      }
      if (situation.phase === "preparation") return decision;
      const alive = new Set(situation.own.map((unit) => unit.id));
      for (const id of [...goals.keys()]) {
        if (alive.has(id)) continue;
        goals.delete(id);
        ordered.delete(id);
      }

      const lead = clamp(((situation.scores?.us ?? 0) - (situation.scores?.them ?? 0)) / 200, -2, 2);
      const groups = new Map<string, { kind: "move" | "attack_move"; goal: Point; units: number[] }>();
      for (const unit of situation.own) {
        if (unit.inside) continue;
        const target = goals.get(unit.id);
        if (!target) continue;
        const role = roleOf(input, unit);
        let at = target.goal;
        let kind: "move" | "attack_move" = target.attack ? "attack_move" : "move";
        if (role) {
          const nearestEnemy = Math.min(2000, ...situation.enemies.map((enemy) => dist(enemy.at, unit.at)));
          const objective = situation.objectives.reduce<(typeof situation.objectives)[number] | null>(
            (best, candidate) => (!best || dist(candidate.at, target.goal) < dist(best.at, target.goal) ? candidate : best),
            null,
          );
          const x = [
            unit.health / 100,
            clamp(dist(unit.at, target.goal) / 1000, 0, 2),
            nearestEnemy / 1000,
            situation.enemies.filter((enemy) => dist(enemy.at, unit.at) <= 500).length / 5,
            situation.own.filter((friend) => friend.id !== unit.id && dist(friend.at, unit.at) <= 300).length / 5,
            objective && dist(objective.at, target.goal) < 100 ? (objective.owner === "us" ? 1 : objective.owner === "them" ? -1 : 0) : 0,
            Math.min(2000, ...situation.enemies.map((enemy) => dist(enemy.at, target.goal))) / 1000,
            situation.timeS / 1800,
            lead,
            situation.own.length / 30,
          ];
          const [ahead, mode] = roleNet(options.squad, ROLES.indexOf(role), x);
          const metres = Math.round(400 * Math.tanh(ahead!));
          if (Math.abs(metres) >= 10) at = shifted(target.goal, context.home, metres);
          if (mode! > 0.5) kind = "move";
          else if (mode! < -0.5) kind = "attack_move";
          (stats.byRole[role] ??= []).push(metres);
        }
        const last = ordered.get(unit.id);
        if (last && last.kind === kind && dist(last.at, at) < 40) continue;
        ordered.set(unit.id, { at, kind });
        if (at !== target.goal) stats.moved += 1;
        const key = `${kind}:${Math.round(at[0] / 25)}:${Math.round(at[1] / 25)}`;
        const group = groups.get(key) ?? { kind, goal: at, units: [] };
        group.units.push(unit.id);
        groups.set(key, group);
      }
      const moves: CommanderOrder[] = [...groups.values()].map((group) => ({ kind: group.kind, units: group.units, goal: group.goal }));
      const orders = [...others, ...moves].slice(0, 30);
      stats.orders += moves.length;
      return { ...decision, orders };
    },
    report: () => ({
      moved: stats.moved,
      orders: stats.orders,
      ahead: Object.fromEntries(
        Object.entries(stats.byRole).map(([role, values]) => [role, Math.round(values.reduce((sum, value) => sum + value, 0) / values.length)]),
      ),
    }),
  } as Commander & { report: () => unknown };
}

// ---------------------------------------------------------------- the experiment

function named(args: string[]) {
  const options: Record<string, string> = {};
  const rest: string[] = [];
  for (let index = 0; index < args.length; index++) {
    if (!args[index]!.startsWith("--")) {
      rest.push(args[index]!);
      continue;
    }
    // a switch (--joint, --now) takes no value: the next flag isn't its value
    const next = args[index + 1];
    options[args[index]!.slice(2)] = next === undefined || next.startsWith("--") ? "" : args[++index]!;
  }
  return { options, rest };
}

async function main() {
  const sim = await import("./tnn-node-sim");
  const { generation, startState, examine } = await import("@/lib/armata/tnn/es");
  const { fitnessOf } = await import("@/lib/armata/tnn/evaluate");
  const { options, rest } = named(process.argv.slice(2));
  const [command, generalId] = rest;
  const [general] = await sim.loadNetworks([generalId!]);
  const generalSpec = { name: general!.name, hidden: general!.hidden, weights: general!.weights, version: general!.version };
  const pool = await sim.simPool(Number(options.workers ?? 10));
  const base = { difficulty: options.difficulty ?? "hard", maxS: Number(options.maxS ?? 2400), decideEveryS: 20 };
  // --joint (or a joint state): the evolution's weights are the general's followed by the role nets', all trained
  // together; the role nets' part is stored divided by JOINT_SCALE, so one sigma nudges them JOINT_SCALE× harder
  const resumed = options.resume ? JSON.parse(await readFile(options.resume, "utf8")) : command === "test" ? JSON.parse(await readFile(rest[2]!, "utf8")) : null;
  const joint: { general: number; scale: number } | null = resumed?.joint ?? (options.joint !== undefined ? { general: general!.weights.length, scale: JOINT_SCALE } : null);
  const split = (w: number[]) =>
    joint
      ? { general: { ...generalSpec, name: `${generalSpec.name}*`, weights: w.slice(0, joint.general) }, squad: w.slice(joint.general).map((value) => value * joint.scale) }
      : { general: generalSpec, squad: w };
  const job = (w: number[], seed: string) =>
    pool.play({ ...base, seed, commander: { kind: "module", module: "scripts/tnn-experiment-squads.ts", options: split(w) } });
  const evaluate = (games: { weights: number[]; seed: string }[]) =>
    Promise.all(
      games.map(async (game) => {
        const result = await job(game.weights, game.seed);
        return fitnessOf({ scores: { us: result.us, them: result.them }, result: result.result as never, held: result.held, timeS: result.battleS } as never);
      }),
    );
  const report = async (label: string, squad: number[], seeds: string[]) => {
    const games = await Promise.all(seeds.map((seed) => job(squad, seed)));
    const score = sim.tally(games);
    console.log(`${label}: ${score.won} won, ${score.lost} lost, ${score.open} open of ${games.length}, lead ${score.lead.toFixed(1)}`);
    console.log("  " + games.map(sim.line).join("  "));
    return games;
  };
  try {
    if (command === "test") {
      const state = resumed;
      const w = options.now !== undefined ? state.w : (state.best?.w ?? state.w);
      await report(`squads (${rest[2]}${options.now !== undefined ? ", now" : `, best gen ${state.best?.gen}`}${joint ? ", joint" : ""})`, w, rest[3]!.split(","));
      return;
    }
    const out = options.out ?? `/tmp/squads-${Date.now()}.json`;
    const settings = { pop: Number(options.pop ?? 12), sigma: Number(options.sigma ?? 0.1), lr: Number(options.lr ?? 0.03), maps: Number(options.maps ?? 8), back: 6 };
    const poolSeeds = options.pool!.split(",");
    const examSeeds = options.exam!.split(",");
    // the role nets to start from: --squad <state file> (its best), else silent ones
    const startSquad: number[] = options.squad
      ? (({ best, w }) => best?.w ?? w)(JSON.parse(await readFile(options.squad, "utf8")))
      : startSquadWeights(Number(options.seed ?? 416));
    const state =
      resumed ??
      startState(joint ? [...general!.weights, ...startSquad.map((value) => value / joint.scale)] : startSquad, Number(options.seed ?? 416));
    if (joint) state.joint = joint;
    console.log(`squads: ${ROLES.length} role nets × ${ROLE_WEIGHTS} weights = ${SQUAD_WEIGHTS}; general ${general!.name}${joint ? ` (${joint.general} weights, trained too; role nets ×${joint.scale})` : " (frozen)"}; ${JSON.stringify(settings)}; state → ${out}`);
    if (!state.best) {
      const start = await examine(state.w, examSeeds, evaluate);
      console.log(`gen ${state.gen} (the start${options.resume ? "" : ": the general alone"}): exam ${start.wins}/${start.losses} of ${start.games}, lead ${start.lead}, fitness ${start.fitness}`);
      state.best = { w: [...state.w], exam: start, gen: state.gen };
    }
    for (let gen = 0; gen < Number(options.gens ?? 12); gen++) {
      const line = await generation(state, settings, poolSeeds, examSeeds, evaluate);
      await writeFile(out, JSON.stringify(state));
      console.log(
        `gen ${line.gen}: exam ${line.exam.wins}/${line.exam.losses} of ${line.exam.games}, lead ${line.exam.lead}, fitness ${line.exam.fitness}; variations mean ${line.mean} top ${line.top}; ${line.seconds} s` +
          (state.best?.gen === line.gen ? " ← best" : ""),
      );
    }
    if (options.test) await report(`best (gen ${state.best?.gen}) on the test maps`, state.best?.w ?? state.w, options.test.split(","));
  } finally {
    await pool.close();
  }
}

if (isMainThread && process.argv[1]?.endsWith("tnn-experiment-squads.ts")) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
