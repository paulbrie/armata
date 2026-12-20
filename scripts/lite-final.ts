import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sizeOf } from "@/lib/lite/armata/protocol";
import { EVAL_SEEDS } from "@/lib/lite/defaults";
import { seededRandom } from "@/lib/lite/map";
import type { LiteConfig } from "@/lib/lite/trainer";
import { LITE_SAVE_VERSION, LiteSaveSchema, type LiteSave } from "@/schemas/entities/lite";
import { ARMIES, type Army } from "@/schemas/entities/tnn";
import { mapSource, options, pool, sideFromSave, sideOf } from "./lite-duel";
import { finalistsPath, readFinalists } from "./lite-finalists";

// 40 maps × 3 armies × 3 opponents × 5 networks = 1,800 battles, about 3.1 h on 16 workers.
export const FINAL_SEEDS = [
  3001, 3002, 3003, 3004, 3005, 3006, 3007, 3008, 3009, 3010,
  3011, 3012, 3013, 3014, 3015, 3016, 3017, 3018, 3019, 3020,
  3021, 3022, 3023, 3024, 3025, 3026, 3027, 3028, 3029, 3030,
  3031, 3032, 3033, 3034, 3035, 3036, 3037, 3038, 3039, 3040,
] as const;
const RESERVED = [[101, 121], [301, 364], [401, 464], [701, 764], [801, 928], [1601, 1616], [2001, 2142], [2201, 2599]] as const;

export function checkFinalSeeds(seeds: readonly number[], config: Pick<LiteConfig, "maps" | "sameMap" | "mapSeed">) {
  if (seeds.length < 2 || new Set(seeds).size !== seeds.length) throw new Error("the final needs at least two distinct map seeds");
  for (const seed of seeds) {
    if (!Number.isSafeInteger(seed) || seed < 1 || seed > 1_000_000_000) throw new Error(`invalid final map seed ${seed}`);
    if (seed <= config.maps || (config.sameMap && seed === config.mapSeed) || (EVAL_SEEDS as readonly number[]).includes(seed) ||
        RESERVED.some(([first, last]) => seed >= first && seed <= last)) throw new Error(`final map seed ${seed} overlaps training, evaluation or a reserved panel`);
  }
}

interface FinalMatch {
  seed: number;
  army: Army;
  opponent: string;
  entrant: number;
}

export function finalMatches(seeds: readonly number[], opponents: string[], entrants: number): FinalMatch[] {
  return seeds.flatMap((seed) => ARMIES.flatMap((army) => opponents.flatMap((opponent) =>
    Array.from({ length: entrants }, (_, entrant) => ({ seed, army, opponent, entrant })),
  )));
}

type FinalResult = FinalMatch & { won: boolean };
const winsOf = (results: FinalResult[]) => results.filter((result) => result.won).length;
const rateOf = (results: FinalResult[]) => winsOf(results) / results.length;
const pct = (rate: number) => `${(rate * 100).toFixed(1)}%`;
const points = (rate: number) => `${rate > 0 ? "+" : ""}${(rate * 100).toFixed(1)} pp`;

// Resample whole seed blocks together so comparisons retain the shared maps, armies and opponents.
function pairedRange(winner: FinalResult[], other: FinalResult[]): [number, number] {
  const others = Map.groupBy(other, (result) => result.seed);
  const differences = Array.from(Map.groupBy(winner, (result) => result.seed), ([seed, results]) =>
    (winsOf(results) - winsOf(others.get(seed)!)) / results.length,
  );
  const random = seededRandom(1);
  const draws = Array.from({ length: 10_000 }, () =>
    differences.reduce((sum) => sum + differences[Math.floor(random() * differences.length)]!, 0) / differences.length,
  ).sort((a, b) => a - b);
  return [draws[250]!, draws[9750]!];
}

export function reportFinal(results: FinalResult[], finalists: string[], reference?: string) {
  const opponents = [...new Set(results.map((result) => result.opponent))];
  const grouped = Map.groupBy(results, (result) => result.entrant);
  const scores = (reference === undefined ? finalists : [...finalists, reference]).map((name, entrant) => {
    const played = grouped.get(entrant)!;
    const byArmy = ARMIES.map((army) => played.filter((result) => result.army === army));
    // Every army has the same number of battles by construction, so each has equal weight.
    return { name, entrant, played, byArmy, rate: rateOf(played) };
  });
  const ranked = scores.slice(0, finalists.length).sort((a, b) => b.rate - a.rate || a.entrant - b.entrant);
  const [winner, runnerUp] = ranked;
  const baseline = reference === undefined ? undefined : scores.at(-1);
  const lines: string[] = [];
  for (const score of baseline ? [...ranked, baseline] : ranked) {
    lines.push(`${score.name}  ${pct(score.rate)} overall (${winsOf(score.played)}/${score.played.length})`);
    for (const [index, army] of ARMIES.entries()) {
      const byArmy = score.byArmy[index]!;
      const cells = opponents.map((opponent) => {
        const battles = byArmy.filter((result) => result.opponent === opponent);
        return `${opponent} ${winsOf(battles)}/${battles.length}`;
      });
      lines.push(`  ${army}  ${pct(rateOf(byArmy))}  ${cells.join("  ")}`);
    }
  }
  lines.push(`Winner ${winner!.name}${runnerUp?.rate === winner!.rate ? " (tied on the final, ahead in the run ranking)" : ""}`);
  for (const other of [runnerUp, baseline]) {
    if (!other) continue;
    const [low, high] = pairedRange(winner!.played, other.played);
    lines.push(`Winner vs ${other.name}  ${points(winner!.rate - other.rate)} overall, 95% paired map bootstrap range [${points(low)}, ${points(high)}]${low <= 0 && high >= 0 ? " (includes zero, so the difference may be chance)" : ""}`);
  }
  const comparison = baseline ?? runnerUp;
  if (comparison) {
    for (const [index, army] of ARMIES.entries()) {
      const gap = rateOf(comparison.byArmy[index]!) - rateOf(winner!.byArmy[index]!);
      // One fewer win in 20 is worth flagging even when gains in the other armies offset it.
      if (gap >= 0.05 - 1e-9) lines.push(`WARNING: ${winner!.name} trailed ${comparison.name} as ${army} by ${points(gap)} (observed gap, warning threshold 5 pp)`);
    }
  }
  return { winner: winner!.entrant, lines };
}

export async function writeWinner(out: string, save: LiteSave) {
  const temp = await mkdtemp(join(dirname(out), ".lite-final-"));
  try {
    const staged = join(temp, "winner.json");
    await writeFile(staged, JSON.stringify(save));
    await rename(staged, out);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function cli() {
  const named = options(process.argv.slice(2));
  if (!named.from || !named.out) {
    console.log("npm run lite:final -- --from <run.json> --out <winner.json> [--reference <save.json>] [--east script:phalanx,script:battery,script:sentinel] [--maps 3001,3002,…] [--duration 1200] [--size small] [--difficulty hard] [--funding equal] [--workers 3]");
    return;
  }
  const out = resolve(named.out);
  if ([named.from, finalistsPath(named.from), named.reference].some((path) => path && resolve(path) === out)) throw new Error("--out must be a separate winner file");
  const archive = await readFinalists(named.from);
  if (!archive?.finalists.length) throw new Error(`no candidates in ${finalistsPath(named.from)}. Collect them with lite:train --finalists N.`);
  const { config, rewards, finalists } = archive;
  const seeds = named.maps === undefined ? FINAL_SEEDS : named.maps.split(",").map(Number);
  const run = LiteSaveSchema.parse(JSON.parse(await readFile(named.from, "utf8")));
  checkFinalSeeds(seeds, run.config);
  checkFinalSeeds(seeds, config);
  const opponents = (named.east ?? "script:phalanx,script:battery,script:sentinel").split(",");
  if (opponents.some((each) => !each) || new Set(opponents).size !== opponents.length) throw new Error("--east needs a comma-separated list of distinct opponents");
  const duration = Number(named.duration ?? 1200);
  const workers = Number(named.workers ?? 3);
  if (!Number.isSafeInteger(duration) || duration < 1 || !Number.isSafeInteger(workers) || workers < 1) throw new Error("--duration and --workers must be positive integers");
  const size = named.size ?? "small";
  if (size !== "small" && size !== "medium" && size !== "large" && size !== "mixed") throw new Error("--size must be small, medium, large or mixed");
  const funding = named.funding ?? "equal";
  if (funding !== "equal" && funding !== "armata") throw new Error("--funding must be equal or armata");
  const difficulty = named.difficulty ?? "hard";
  if (difficulty !== "easy" && difficulty !== "medium" && difficulty !== "hard") throw new Error("--difficulty must be easy, medium or hard");
  const labels = finalists.map((candidate) => `generation ${candidate.generation} (run ${candidate.wins}/${candidate.maps})`);
  const reference = named.reference ? `reference ${named.reference}` : undefined;
  const jobs = finalMatches(seeds, opponents, finalists.length + Number(!!reference));
  console.log(`${jobs.length} battles across ${seeds.length} maps, ${ARMIES.length} armies and ${opponents.length} opponents. About ${(jobs.length / 576).toFixed(2)} h on one 16-worker server at 576 battles/h.`);
  const west = await Promise.all(finalists.map((candidate, index) => sideFromSave({ config, rewards, slots: candidate.slots }, labels[index]!)));
  if (named.reference) west.push(await sideOf(`file:${named.reference}`));
  const east = new Map(await Promise.all(opponents.map(async (opponent) => [opponent, await sideOf(opponent)] as const)));
  const sims = await pool(workers);
  console.log(`Playing on ${sims.size} workers (${duration} s, ${size} maps, ${funding} funding, AI ${difficulty}).`);
  const results: FinalResult[] = [];
  try {
    for (const [seed, matches] of Map.groupBy(jobs, (job) => job.seed)) {
      // Clear this cache between seed blocks so a larger panel doesn't hold every map in memory.
      const maps = new Map<string, ReturnType<typeof mapSource>>();
      results.push(...await Promise.all(matches.map(async (match) => {
        const opponent = east.get(match.opponent)!;
        const map = await mapSource(String(seed), opponent.kind !== "ai", difficulty, match.army, sizeOf({ mapSize: size }, seed), maps);
        const result = await sims.play({ seed: String(seed), west: west[match.entrant]!, east: opponent, duration, funding, traceS: 0 }, map);
        return { ...match, won: result.outcome === "won" };
      })));
      console.log(`Map ${seed} done (${results.length}/${jobs.length} battles)`);
    }
  } finally {
    await sims.close();
  }
  const report = reportFinal(results, labels, reference);
  for (const line of report.lines) console.log(line);
  const winner = finalists[report.winner]!;
  const save = LiteSaveSchema.parse({ version: LITE_SAVE_VERSION, config, rewards, generation: winner.generation, slots: winner.slots, history: [] });
  await writeWinner(out, save);
  console.log(`Saved generation ${winner.generation} to ${out}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cli().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
