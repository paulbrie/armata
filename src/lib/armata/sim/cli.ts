import { execFile, execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { copyFile, mkdir, rename } from "node:fs/promises";
import { join, resolve } from "node:path";
import { BriefingSchema } from "@/schemas/armata/briefing";
import type { WireOrder } from "@/schemas/armata/orders";
import {
  SimNewResultSchema,
  SimTickResultSchema,
  type SimNewResult,
  type SimSettings,
  type SimTickResult,
} from "@/schemas/armata/sim";
import { buildBattleContext } from "@/lib/armata/situation";
import { duelMapKey, mapKey } from "@/lib/armata/sim/maps";
import type { MapInfo, SimBackend, SimGame } from "@/lib/armata/sim/types";

/**
 * `armata`, Armata's battle simulation as a command line (developer docs, "Running the simulation"), fetched by
 * `npm run armata:fetch -- --sim` into vendor/armata-sim/. A battle is a JSON state file; each `tick` replays
 * it from its start to its tick (deterministic: the digest proves it), admits the orders and runs on. So a
 * call costs more the longer the battle has gone on: run several ticks per call.
 */

export const DEFAULT_SIM_BIN = "vendor/armata-sim/armata";

/** Runs the program with these arguments (and this standard input), resolving its standard output. */
export type SimRunner = (args: string[], stdin?: string, signal?: AbortSignal) => Promise<string>;

export class SimMissingError extends Error {
  constructor(bin: string) {
    super(`Armata's simulation is not at ${bin}: run \`npm run armata:fetch -- --sim\``);
    this.name = "SimMissingError";
  }
}

export class SimFailedError extends Error {
  constructor(
    readonly args: string[],
    readonly stderr: string,
  ) {
    super(`armata ${args[0]} failed: ${stderr.trim().split("\n").slice(-3).join(" ") || "no reason given"}`);
    this.name = "SimFailedError";
  }
}

/**
 * Whether a build's commands are under `sim` (armata.game's build of 2026-12-13: `armata sim new|tick|briefing|check`,
 * beside `render`; before, `armata new|tick…`), from its help. Asked once per program.
 */
export function simPrefix(help: string): string[] {
  return /^\s+sim\s/m.test(help) && !/^\s+armata new\b/m.test(help) ? ["sim"] : [];
}

/** The real program. Its output is one line, but a briefing is a few MB: the buffer is generous. */
export function processRunner(bin: string): SimRunner {
  const path = resolve(bin);
  if (!existsSync(path)) throw new SimMissingError(path);
  let prefix: string[] | null = null;
  const prefixed = (args: string[]) => {
    if (prefix) return [...prefix, ...args];
    let help = "";
    try {
      help = execFileSync(path, ["--help"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 10_000 });
    } catch (error) {
      // a build that answers --help with a non-zero status (or on stderr) still prints it
      const failed = error as { stdout?: unknown; stderr?: unknown };
      help = `${String(failed.stdout ?? "")}\n${String(failed.stderr ?? "")}`;
    }
    // kept only when it reads as a help (it names `sim`, or the older `armata new`): a probe that failed (no memory, a
    // loader's message, a timeout) is asked again next time
    const found = simPrefix(help);
    if (found.length || /^\s+armata new\b/m.test(help)) prefix = found;
    return [...found, ...args];
  };
  return (args, stdin, signal) =>
    new Promise((resolvePromise, reject) => {
      const child = execFile(path, prefixed(args), { maxBuffer: 256 * 1024 * 1024, signal }, (error, stdout, stderr) => {
        if (error) reject(signal?.aborted ? error : new SimFailedError(args, String(stderr || error.message)));
        else resolvePromise(String(stdout));
      });
      if (stdin !== undefined) child.stdin?.end(stdin);
    });
}

/** An order for a player the command line commands. */
export interface SimOrder {
  player: string;
  order: WireOrder;
  queued?: boolean;
}

export interface TickOptions {
  orders?: SimOrder[];
  /** ticks to run (1 if left out); stops early when the battle ends */
  ticks?: number;
  /** print that side's view after the ticks */
  observe?: string;
  /** write the state here rather than back over the file */
  out?: string;
  signal?: AbortSignal;
}

const lastLine = (stdout: string) => stdout.trim().split("\n").at(-1) ?? "";

/**
 * Where a simulation build's maps are kept: `<root>/maps/build-…`, the build told apart by the binary's size and
 * time. A state made by another build is refused (by the command line, and by the site's engine in the lab), so
 * a simulation fetched again (`npm run armata:fetch -- --sim`, after armata.game updates) starts a fresh cache by
 * itself instead of serving the last build's maps.
 */
export function mapsDirFor(root: string, bin: string): string {
  return mapsDirOfBuild(root, statSync(bin));
}

/** A build's maps folder from its binary's size and time as they were (#945: a pinned copy's, the build it copied). */
export const mapsDirOfBuild = (root: string, build: { size: number; mtimeMs: number }): string =>
  join(root, "maps", `build-${build.size.toString(36)}-${Math.floor(build.mtimeMs).toString(36)}`);

export class ArmataSim {
  constructor(private readonly run: SimRunner) {}

  static fromBinary(bin: string = DEFAULT_SIM_BIN): ArmataSim {
    return new ArmataSim(processRunner(bin));
  }

  /** Makes a battle as a room's Start does (`humans`: the sides we command; the others are the built-in AI). */
  async newBattle(
    out: string,
    { settings, humans = ["blue"], signal }: { settings?: SimSettings; humans?: string[]; signal?: AbortSignal } = {},
  ): Promise<SimNewResult> {
    const args = ["new", "--out", out];
    if (settings) args.push("--settings", JSON.stringify(settings));
    for (const side of humans) args.push("--human", side);
    return SimNewResultSchema.parse(JSON.parse(lastLine(await this.run(args, undefined, signal))));
  }

  /** The player's briefing, as a battle server answers it (parse it with `BriefingSchema`). */
  async briefing(state: string, player: string, signal?: AbortSignal): Promise<unknown> {
    return JSON.parse(lastLine(await this.run(["briefing", state, player], undefined, signal)));
  }

  async tick(state: string, { orders = [], ticks, observe, out, signal }: TickOptions = {}): Promise<SimTickResult> {
    const args = ["tick", state];
    // orders go in on standard input: a decision's list can outgrow an argument
    if (orders.length) args.push("--orders", "-");
    if (ticks !== undefined) args.push("--ticks", String(ticks));
    if (observe) args.push("--observe", observe);
    if (out) args.push("--out", out);
    const stdin = orders.length
      ? JSON.stringify(orders.map((item) => ({ player: item.player, order: item.order, queued: item.queued ?? false })))
      : undefined;
    return SimTickResultSchema.parse(JSON.parse(lastLine(await this.run(args, stdin, signal))));
  }
}

// --- the backend the episodes play on ------------------------------------------------------------------

export { mapKey, duelMapKey };

export interface CliMap extends MapInfo {
  /** the tick-0 state file every game on this map starts from */
  state: string;
  /** our player's briefing, as the command line printed it (the browser's lab builds its context from it) */
  briefing: unknown;
  /** a duel's map (#416): red's player and briefing (blue's are the map's own) */
  rival?: { side: string; player: string; briefing: unknown };
}

/**
 * Episodes on the command line: a map's battle is made once (`new` takes seconds: it builds the map) and kept
 * in `mapsDir`; each game copies it into `workDir` (one file per slot) and ticks it there.
 */
/** maps kept in memory at most (each holds its briefings, a few MB of JSON); the rest are read again from their files */
export const MAPS_IN_MEMORY = 24;
/** maps made at once at most (each `new` takes a core and some 300 MB for seconds); the others wait their turn */
export const MAPS_MADE_AT_ONCE = 2;

export class CliBackend implements SimBackend {
  /** the maps made or read, the latest used last (#733: bounded: sizes and duels multiply them) */
  private readonly maps = new Map<string, Promise<CliMap>>();
  /** maps being made now, and those waiting to be */
  private making = 0;
  private readonly waiting: (() => void)[] = [];

  /** `make` once fewer than `MAPS_MADE_AT_ONCE` maps are being made. */
  private async madeInTurn<T>(make: () => Promise<T>): Promise<T> {
    // a turn: taken now, or handed over by a map finished (so none slips in between)
    if (this.making >= MAPS_MADE_AT_ONCE) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.making += 1;
    try {
      return await make();
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.making -= 1;
    }
  }

  /** A map kept, marked as just used; a new one past `MAPS_IN_MEMORY` lets the least recently used go (its file stays). */
  private kept(key: string, make: () => Promise<CliMap>): Promise<CliMap> {
    let map = this.maps.get(key);
    if (map) this.maps.delete(key);
    else {
      map = make();
      map.catch(() => this.maps.delete(key));
    }
    this.maps.set(key, map);
    while (this.maps.size > MAPS_IN_MEMORY) this.maps.delete(this.maps.keys().next().value!);
    return map;
  }

  constructor(
    private readonly sim: ArmataSim,
    private readonly dirs: { mapsDir: string; workDir: string },
  ) {}

  /**
   * `duel` (#416): a battle with no built-in AI, both sides commanded by us (the lab's duels): made as blue's, red's
   * briefing beside it (no difficulty: nobody's AI plays)
   */
  prepare(
    settings: SimSettings,
    { side = "blue", duel = false, signal }: { side?: string; duel?: boolean; signal?: AbortSignal } = {},
  ): Promise<CliMap> {
    if (duel) return this.prepareDuel(settings, signal);
    return this.kept(`${mapKey(settings)}-${side}`, () => this.make(settings, side, signal));
  }

  private async make(settings: SimSettings, side: string, signal?: AbortSignal): Promise<CliMap> {
    await mkdir(this.dirs.mapsDir, { recursive: true });
    const key = mapKey(settings);
    // one file per map and side we command (the other side is the built-in AI's)
    const state = join(this.dirs.mapsDir, `${key}-${side}.json`);
    if (!existsSync(state)) {
      await this.madeInTurn(() => this.sim.newBattle(`${state}.part`, { settings, humans: [side], signal }));
      // made aside, then renamed: another trainer reading the cache never sees half a file
      await rename(`${state}.part`, state);
    }
    const player = `${side}-1`;
    const briefing = await this.sim.briefing(state, player, signal);
    return { key, state, context: buildBattleContext(BriefingSchema.parse(briefing)), player, side, briefing };
  }

  private prepareDuel(settings: SimSettings, signal?: AbortSignal): Promise<CliMap> {
    const plain: SimSettings = { ...settings, difficulty: undefined };
    const key = duelMapKey(plain);
    return this.kept(key, () => this.makeDuel(plain, key, signal));
  }

  private async makeDuel(settings: SimSettings, key: string, signal?: AbortSignal): Promise<CliMap> {
    await mkdir(this.dirs.mapsDir, { recursive: true });
    const state = join(this.dirs.mapsDir, `${key}.json`);
    if (!existsSync(state)) {
      await this.madeInTurn(() => this.sim.newBattle(`${state}.part`, { settings, humans: ["blue", "red"], signal }));
      await rename(`${state}.part`, state);
    }
    const [blue, red] = await Promise.all([this.sim.briefing(state, "blue-1", signal), this.sim.briefing(state, "red-1", signal)]);
    return {
      key,
      state,
      context: buildBattleContext(BriefingSchema.parse(blue)),
      player: "blue-1",
      side: "blue",
      briefing: blue,
      rival: { side: "red", player: "red-1", briefing: red },
    };
  }

  async open(map: MapInfo, slot: number): Promise<SimGame> {
    const start = (map as CliMap).state;
    if (!start) throw new Error(`the map ${map.key} was not prepared by this backend`);
    await mkdir(this.dirs.workDir, { recursive: true });
    const file = join(this.dirs.workDir, `game-${slot}.json`);
    await copyFile(start, file);
    return {
      look: (signal) => this.sim.tick(file, { ticks: 0, observe: map.side, signal }),
      step: (orders, ticks, signal) => this.sim.tick(file, { orders, ticks, observe: map.side, signal }),
    };
  }
}
