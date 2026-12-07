import type { EpisodeResult } from "@/lib/armata/sim/episode";
import type { WasmMapSource } from "@/lib/armata/sim/wasm";
import type { EngineFiles } from "@/lib/armata/lab/engine";
import type { FromWorker, GameJob, ToWorker, WorkerMemory } from "@/lib/armata/lab/protocol";

/**
 * The lab page's game workers (public/lab/sim-worker.js): one per lane, started on first use, each loading
 * Armata's engine once and then playing the games it is given, one at a time. A lane's game is cut by
 * terminating its worker (a game is a tight loop: it won't read a message until it ends); the next game on
 * that lane starts a fresh worker. Its size can change while it plays (#412): more lanes start at once; fewer
 * let the games under way finish, then close the lanes beyond it.
 */

/** The most lanes (workers) a pool has, whatever the computer. */
export const MAX_LANES = 16;

/** The parts of a Worker the pool uses (tests give fakes). */
export interface WorkerLike {
  postMessage(message: ToWorker): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<FromWorker>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
}

export class WorkerFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkerFailedError";
  }
}

/** What a lane (a core) is doing, for the page: loading its engine, playing a game, or between games. */
export interface LaneStatus {
  state: "loading" | "playing" | "idle";
  /** the game under way (or the last one): its map, battle seconds played of at most `maxS`, its score */
  seed: string | null;
  timeS: number;
  maxS: number;
  us: number;
  them: number;
  /** the games this lane has finished */
  games: number;
  /** its worker's WebAssembly memories after its last game (MB) */
  memory?: WorkerMemory;
}

/**
 * The maps a worker keeps. A map is a 2–3.5 MB scenario, held as a string in every worker it was sent to; with an
 * exam and a pool of 30+ maps each, 16 workers keeping them all would take several GB. Past this, a worker
 * forgets the map it played longest ago (the page sends it again if it comes back).
 */
export const MAPS_PER_WORKER = 12;

/** Records `key` as just played on a lane; the keys it forgets, oldest first, to stay within `limit`. */
export function touchMap(maps: Set<string>, key: string, limit: number = MAPS_PER_WORKER): string[] {
  maps.delete(key);
  maps.add(key);
  const drop: string[] = [];
  for (const old of maps) {
    if (maps.size - drop.length <= limit) break;
    drop.push(old);
  }
  for (const old of drop) maps.delete(old);
  return drop;
}

interface Lane {
  worker: WorkerLike;
  ready: Promise<void>;
  /** the maps this worker holds, least recently played first (at most MAPS_PER_WORKER) */
  maps: Set<string>;
  pending: { id: number; resolve: (result: EpisodeResult) => void; reject: (error: Error) => void } | null;
  status: LaneStatus;
  /** the worker's own failure (its engine or decoder, or its script) */
  fail: (error: Error) => void;
}

export interface LabPoolOptions {
  size: number;
  spawn: () => WorkerLike;
  engine: EngineFiles;
  /** after a worker loaded its engine (milliseconds it took) */
  onReady?: (ms: number) => void;
  /** a lane's status changed; null: the lane closed (its worker gone) */
  onLane?: (slot: number, status: LaneStatus | null) => void;
}

const laneCount = (size: number) => Math.max(1, Math.min(MAX_LANES, Math.floor(size) || 1));

export class LabPool {
  private lanesWanted: number;
  private readonly lanes = new Map<number, Lane>();
  private readonly resized = new Set<() => void>();
  /** games finished by slot (a lane's worker may be replaced; its count stays) */
  private readonly finished = new Map<number, number>();
  private nextId = 1;
  private closed = false;

  constructor(private readonly options: LabPoolOptions) {
    this.lanesWanted = laneCount(options.size);
  }

  /** Games at once: lanes 0 … size − 1 take new games. */
  get size(): number {
    return this.lanesWanted;
  }

  /** Plays more (or fewer) games at once from now on; the games under way finish where they are. */
  resize(size: number): void {
    const next = laneCount(size);
    if (next === this.lanesWanted) return;
    this.lanesWanted = next;
    for (const [slot, lane] of this.lanes) if (slot >= next && !lane.pending) this.drop(slot, lane);
    for (const listener of [...this.resized]) listener();
  }

  /** Calls `listener` after each resize; returns its removal. */
  onResize(listener: () => void): () => void {
    this.resized.add(listener);
    return () => this.resized.delete(listener);
  }

  private lane(slot: number): Lane {
    const existing = this.lanes.get(slot);
    if (existing) return existing;
    const worker = this.options.spawn();
    let readyResolve!: () => void;
    let readyReject!: (error: Error) => void;
    const ready = new Promise<void>((resolve, reject) => {
      readyResolve = resolve;
      readyReject = reject;
    });
    ready.catch(() => {});
    const lane: Lane = {
      worker,
      ready,
      maps: new Set(),
      pending: null,
      status: { state: "loading", seed: null, timeS: 0, maxS: 0, us: 0, them: 0, games: this.finished.get(slot) ?? 0 },
      fail: (error) => {
        readyReject(error);
        lane.pending?.reject(error);
        lane.pending = null;
        this.drop(slot, lane);
      },
    };
    worker.onmessage = (event) => {
      const message = event.data;
      if (message.type === "ready") {
        this.options.onReady?.(message.ms);
        if (lane.status.state === "loading") this.tell(slot, lane, { state: "idle" });
        readyResolve();
      } else if (message.type === "result") {
        if (lane.pending?.id === message.id) {
          this.finished.set(slot, (this.finished.get(slot) ?? 0) + 1);
          this.tell(slot, lane, {
            state: "idle",
            timeS: Math.round(message.result.timeS),
            games: this.finished.get(slot)!,
            ...(message.memory ? { memory: message.memory } : {}),
          });
          lane.pending.resolve(message.result);
          lane.pending = null;
        }
      } else if (message.type === "progress") {
        if (lane.pending?.id === message.id) this.tell(slot, lane, { timeS: message.timeS, us: message.us, them: message.them });
      } else if (message.type !== "error") {
        // a watched game's scene and frames: the pool only plays training games
      } else if (message.id === null) lane.fail(new WorkerFailedError(message.message));
      else if (lane.pending?.id === message.id) {
        lane.pending.reject(new Error(message.message));
        lane.pending = null;
      }
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      lane.fail(new WorkerFailedError(`The lab's game worker failed: ${event.message || "it could not start"}`));
    };
    worker.postMessage({ type: "init", engine: this.options.engine });
    this.lanes.set(slot, lane);
    this.options.onLane?.(slot, { ...lane.status });
    return lane;
  }

  private tell(slot: number, lane: Lane, change: Partial<LaneStatus>): void {
    lane.status = { ...lane.status, ...change };
    if (this.lanes.get(slot) === lane) this.options.onLane?.(slot, { ...lane.status });
  }

  private drop(slot: number, lane: Lane): void {
    lane.worker.terminate();
    if (this.lanes.get(slot) === lane) {
      this.lanes.delete(slot);
      this.options.onLane?.(slot, null);
    }
  }

  /** Plays one game on lane `slot` (0 … size − 1, one game at a time each). */
  async play(slot: number, job: GameJob, mapKey: string, map: WasmMapSource, signal?: AbortSignal): Promise<EpisodeResult> {
    if (this.closed) throw new Error("the lab's workers were closed");
    signal?.throwIfAborted();
    const lane = this.lane(slot);
    if (lane.pending) throw new Error(`lane ${slot} is already playing a game`);
    const id = this.nextId++;
    const result = new Promise<EpisodeResult>((resolve, reject) => {
      lane.pending = { id, resolve, reject };
    });
    const onAbort = () => {
      lane.pending?.reject(signal!.reason instanceof Error ? signal!.reason : new DOMException("Aborted", "AbortError"));
      lane.pending = null;
      this.drop(slot, lane);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      await Promise.race([lane.ready, result]);
      signal?.throwIfAborted();
      const send = !lane.maps.has(mapKey);
      const drop = touchMap(lane.maps, mapKey);
      lane.worker.postMessage({ type: "game", id, job, mapKey, map: send ? map : null, ...(drop.length ? { drop } : {}) });
      this.tell(slot, lane, { state: "playing", seed: job.seed, timeS: 0, maxS: job.maxS, us: 0, them: 0 });
      return await result;
    } finally {
      signal?.removeEventListener("abort", onAbort);
      // a lane beyond a smaller size closes once its game is over (its engine's memory with it)
      if (slot >= this.lanesWanted && this.lanes.get(slot) === lane && !lane.pending) this.drop(slot, lane);
    }
  }

  /** Every worker gone (their engines' memory with them). */
  close(): void {
    this.closed = true;
    this.resized.clear();
    for (const [slot, lane] of this.lanes) {
      lane.pending?.reject(new Error("the lab's workers were closed"));
      lane.pending = null;
      this.drop(slot, lane);
    }
  }
}
