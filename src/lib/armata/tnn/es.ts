import { dice } from "@/lib/armata/tnn/net";

/**
 * The trainer: carsim's method (its car and arm labs), an evolution strategy. Each generation tries `pop`
 * variations of the network (pop/2 random nudges, each one way and the opposite), every variation on the same
 * maps (new ones each generation, so a lucky map can't pass for a better network), ranks them, and moves the
 * network towards the better ones with Adam. After each generation the network sits its exam (fixed maps); the
 * best examined network is what the training gives. No gradients, no GPU: only games and their results.
 *
 * Who plays the games is the caller's: `evaluate(games)` → one fitness per game, in order.
 */

export interface EsSettings {
  /** variations per generation (even: pairs of opposite nudges) */
  pop: number;
  /** the nudges' size */
  sigma: number;
  /** Adam's step */
  lr: number;
  /** maps each variation plays per generation */
  maps: number;
  /** generations without a new best (and worse than it) before going back to the best */
  back: number;
}

export const DEFAULT_ES: EsSettings = { pop: 8, sigma: 0.3, lr: 0.1, maps: 1, back: 6 };

export interface Game {
  weights: number[];
  /** the map's seed */
  seed: string;
}

export interface GameScore {
  fitness: number;
  won: boolean;
  lost: boolean;
  /** our score less theirs at the end */
  lead: number;
  /** battle seconds the game lasted (preparation included) */
  battleS?: number;
}

export type Evaluate = (games: Game[]) => Promise<GameScore[]>;

export interface Exam {
  games: number;
  wins: number;
  losses: number;
  /** the average lead (our score less theirs) */
  lead: number;
  fitness: number;
  /** the games' average length, in battle seconds (absent: a line from before it was kept) */
  battleS?: number;
}

/** One line of the chart a generation. */
export interface GenerationLine {
  gen: number;
  exam: Exam;
  /** the variations' average and best fitness */
  mean: number;
  top: number;
  /** wall-clock seconds the generation took */
  seconds: number;
  /** the variations' games' average length, in battle seconds (absent: a line from before it was kept) */
  battleS?: number;
}

/** The games' average length in battle seconds, whole; undefined when none says. */
export function meanBattleS(scores: GameScore[]): number | undefined {
  const lengths = scores.flatMap((score) => (score.battleS === undefined ? [] : [score.battleS]));
  return lengths.length ? Math.round(lengths.reduce((sum, value) => sum + value, 0) / lengths.length) : undefined;
}

/** A training as it stands: everything needed to carry on after a restart (JSON-safe). */
export interface EsState {
  w: number[];
  m: number[];
  v: number[];
  /** Adam's step count (reset when going back to the best) */
  k: number;
  gen: number;
  /** the dice's state */
  rnd: number;
  best: { w: number[]; exam: Exam; gen: number } | null;
  since: number;
}

export function startState(weights: number[], seed: number): EsState {
  const n = weights.length;
  return { w: [...weights], m: new Array(n).fill(0), v: new Array(n).fill(0), k: 0, gen: 0, rnd: seed >>> 0, best: null, since: 0 };
}

/** Is exam a better than exam b? More wins, then fewer losses, then a bigger lead. */
export const betterExam = (a: Exam, b: Exam | null | undefined) =>
  !b || a.wins > b.wins || (a.wins === b.wins && (a.losses < b.losses || (a.losses === b.losses && a.fitness > b.fitness)));

export async function examine(weights: number[], seeds: string[], evaluate: Evaluate): Promise<Exam> {
  const scores = await evaluate(seeds.map((seed) => ({ weights, seed })));
  const mean = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0);
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return {
    games: scores.length,
    wins: scores.filter((score) => score.won).length,
    losses: scores.filter((score) => score.lost).length,
    lead: round(mean(scores.map((score) => score.lead))),
    fitness: round(mean(scores.map((score) => score.fitness))),
    battleS: meanBattleS(scores),
  };
}

/**
 * One generation, then the exam. `pool`: the maps a generation draws its `maps` from; `examSeeds`: the exam's.
 * Mutates and returns `state`; the line is for the chart.
 */
/**
 * A generation's maps: `count` of the pool's entries drawn without replacement (once the pool is used up, from a
 * fresh pass), so `maps` as many as the pool's maps plays each of them once: with 101–108 and 8 maps, every
 * variation plays exactly the exam's maps (#416). A map listed twice is twice as likely, as before.
 */
export function pickMaps(pool: string[], count: number, rnd: () => number): string[] {
  const picked: string[] = [];
  let left: string[] = [];
  while (picked.length < count && pool.length) {
    if (!left.length) left = [...pool];
    picked.push(left.splice(Math.floor(rnd() * left.length), 1)[0]!);
  }
  return picked;
}

export async function generation(
  state: EsState,
  settings: EsSettings,
  pool: string[],
  examSeeds: string[],
  evaluate: Evaluate,
): Promise<GenerationLine> {
  const started = Date.now();
  const rnd = dice(state.rnd);
  const n = state.w.length;
  const pairs = Math.max(1, Math.floor(settings.pop / 2));
  const pop = pairs * 2;
  const seeds = pickMaps(pool, settings.maps, rnd);

  const eps: number[][] = [];
  const games: Game[] = [];
  for (let p = 0; p < pairs; p++) {
    const e = Array.from({ length: n }, () => rnd.gauss());
    eps.push(e);
    for (const sign of [1, -1]) {
      const weights = state.w.map((value, i) => value + sign * settings.sigma * e[i]!);
      for (const seed of seeds) games.push({ weights, seed });
    }
  }
  const scores = await evaluate(games);
  const fits = new Array<number>(pop).fill(0);
  scores.forEach((score, index) => (fits[Math.floor(index / seeds.length)]! += score.fitness / seeds.length));

  // ranks, −0.5 … 0.5: one lucky game doesn't run away with it
  const order = [...fits.keys()].sort((a, b) => fits[a]! - fits[b]! || a - b);
  const utility = new Array<number>(pop);
  order.forEach((variation, rank) => (utility[variation] = pop > 1 ? rank / (pop - 1) - 0.5 : 0));
  const grad = new Array<number>(n).fill(0);
  eps.forEach((e, p) => {
    const d = utility[2 * p]! - utility[2 * p + 1]!;
    for (let i = 0; i < n; i++) grad[i]! += (d * e[i]!) / (pop * settings.sigma);
  });
  state.k += 1;
  const b1 = 1 - 0.9 ** state.k;
  const b2 = 1 - 0.999 ** state.k;
  for (let i = 0; i < n; i++) {
    state.m[i] = 0.9 * state.m[i]! + 0.1 * grad[i]!;
    state.v[i] = 0.999 * state.v[i]! + 0.001 * grad[i]! * grad[i]!;
    state.w[i]! += (settings.lr * (state.m[i]! / b1)) / (Math.sqrt(state.v[i]! / b2) + 1e-8);
  }
  state.gen += 1;
  state.rnd = rnd.state();

  const exam = await examine(state.w, examSeeds, evaluate);
  if (betterExam(exam, state.best?.exam)) {
    state.best = { w: [...state.w], exam, gen: state.gen };
    state.since = 0;
  } else if (state.best && ++state.since >= settings.back && betterExam(state.best.exam, exam)) {
    // wandered off: back to the best, Adam afresh
    state.w = [...state.best.w];
    state.m.fill(0);
    state.v.fill(0);
    state.k = 0;
    state.since = 0;
  }
  const mean = fits.reduce((sum, value) => sum + value, 0) / pop;
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return {
    gen: state.gen,
    exam,
    mean: round(mean),
    top: round(Math.max(...fits)),
    seconds: Math.round((Date.now() - started) / 1000),
    battleS: meanBattleS(scores),
  };
}
