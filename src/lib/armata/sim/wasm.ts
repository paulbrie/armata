import { BriefingSchema } from "@/schemas/armata/briefing";
import { CommandAckSchema, type CommandAck } from "@/schemas/armata/orders";
import type { SimSettings, SimTickResult } from "@/schemas/armata/sim";
import { buildBattleContext } from "@/lib/armata/situation";
import { mapKey } from "@/lib/armata/sim/maps";
import type { MapInfo, SimBackend, SimGame } from "@/lib/armata/sim/types";
import type { ViewDecoder } from "@/lib/armata/view-decoder";

/**
 * Episodes in memory, on Armata's game module (the WebAssembly the site ships; knowledge/armata-browser-sim.md):
 * a battle resumed from a map's tick-0 state and stepped tick by tick (the built-in AI plays the other side
 * inside `step()`, as in the command line: the digests are the same), our side's view decoded by Armata's decoder (`frame_reader` + `toPlain`). No replay from the
 * start on each call, as the command line does: a tick costs the same at minute 1 and at minute 9.
 *
 * Pure: the engine, the decoder and the maps are injected (a browser worker loads them; tests fake them).
 */

// The engine's shapes this file uses (wasm-bindgen classes; strings are JSON).
export interface EngineBattle {
  tick(): number;
  finished(): boolean;
  digest(): string;
  /** one tick, the built-in AI's seats included (as the command line runs them: same digests) */
  step(): void;
  /** the ack JSON (`error`, `applied_tick`, `refused`) */
  accept_order(side: string, player: string, order: string, queued: boolean): string;
  /** the side's publication: its length in words; the words are at `publication_ptr(side)` in the engine's memory */
  publish(side: string): number;
  publication_ptr(side: string): number;
  observation_layout(): string;
  free(): void;
  /**
   * The side's publication's words, when the engine hands them over itself (armata.game since 2026-12-10: its battle
   * behind a session, `lab/engine.ts`, no pointer into its memory); else `publish` and `publication_ptr` give them
   */
  words?(side: string): Uint32Array;
}

export interface GameEngine {
  /**
   * `resume`: from a map's tick-0 state (its recording says which scenario: an edited one is refused); `new`: a battle
   * started afresh from a scenario and the map's seed (#733: one whose rules were edited)
   */
  Battle: { resume(scenario: string, replay: string, tick: number): EngineBattle; new (scenario: string, seed: bigint): EngineBattle };
  memory: WebAssembly.Memory;
}

/** A map as the server serves it (GET /api/lab/maps/:seed): the command line's tick-0 state and the briefing. */
export interface WasmMapSource {
  key: string;
  side: string;
  player: string;
  scenario: string;
  replay: string;
  tick: number;
  briefing: unknown;
  /** a duel's map (#416: no built-in AI, both sides commanded here): the other side's player and briefing */
  rival?: WasmSeat;
  /**
   * #733: its scenario was edited (a rule changed): its recording no longer matches it, so the battle starts afresh
   * from the scenario with the recording's seed (the same map) rather than resuming the recording
   */
  fresh?: boolean;
}

/** A side's seat in a map: its player and briefing. */
export interface WasmSeat {
  side: string;
  player: string;
  briefing: unknown;
}

interface WasmMap extends MapInfo {
  source: WasmMapSource;
}

/** A recording's seed (the map's: a battle started afresh from its scenario with it plays the same map). */
export function seedOf(replay: string): bigint {
  const seed = (JSON.parse(replay) as { seed?: unknown }).seed;
  if (typeof seed !== "number" && typeof seed !== "string") throw new EngineError("The map's recording has no seed");
  return BigInt(seed);
}

export class EngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EngineError";
  }
}

export class WasmGame implements SimGame {
  private freed = false;
  /** the other sides' decoders (`view()`), one per side: a side's publications are decoded in order */
  private readonly others = new Map<string, ViewDecoder>();

  constructor(
    private readonly engine: GameEngine,
    private readonly battle: EngineBattle,
    private readonly decoder: ViewDecoder,
    private readonly side: string,
    /** makes a decoder for another side's view (`view()`); without it, only our side's */
    private readonly newDecoder?: () => ViewDecoder,
  ) {
    decoder.open(battle.observation_layout());
  }

  /**
   * A side's view now (the plain view, as `observation`): our side's is the last step's, decoded again from a
   * fresh publication; another side's needs `newDecoder`. What the lab's battle movie draws from (#411).
   */
  view(side: string): unknown {
    this.check();
    if (side === this.side) {
      this.decoder.decode(this.words(side));
      return this.decoder.plainView();
    }
    let decoder = this.others.get(side);
    if (!decoder) {
      if (!this.newDecoder) throw new EngineError("this game decodes only its own side's view");
      decoder = this.newDecoder();
      decoder.open(this.battle.observation_layout());
      this.others.set(side, decoder);
    }
    decoder.decode(this.words(side));
    return decoder.plainView();
  }

  private words(side: string): Uint32Array {
    if (this.battle.words) return this.battle.words(side);
    const length = this.battle.publish(side);
    // copied out: the engine's memory may grow (and move) on the next call
    return new Uint32Array(this.engine.memory.buffer, this.battle.publication_ptr(side), length).slice();
  }

  private result(acks: { player: string; ack: CommandAck }[]): SimTickResult {
    this.decoder.decode(this.words(this.side));
    return {
      tick: this.battle.tick(),
      digest: this.battle.digest(),
      finished: this.battle.finished(),
      acks,
      observation: this.decoder.plainView() ?? undefined,
    };
  }

  async look(): Promise<SimTickResult> {
    this.check();
    return this.result([]);
  }

  async step(orders: Parameters<SimGame["step"]>[0], ticks: number, signal?: AbortSignal): Promise<SimTickResult> {
    this.check();
    const acks = orders.map(({ player, order, side }) => ({
      player,
      ack: CommandAckSchema.parse(JSON.parse(this.battle.accept_order(side ?? this.side, player, JSON.stringify(order), false))),
    }));
    for (let n = 0; n < ticks && !this.battle.finished(); n++) {
      // a long run of ticks is still one call: look at the signal now and then
      if (n % 300 === 299) signal?.throwIfAborted();
      this.battle.step();
    }
    return this.result(acks);
  }

  /**
   * The engine's memory back (a game is a few hundred MB while it fights), and the decoders' (#416: never freed, a
   * lab worker's decoder memory grew with every game it played until the browser killed the tab: code 5).
   */
  free(): void {
    if (this.freed) return;
    this.freed = true;
    this.battle.free();
    this.decoder.free?.();
    for (const decoder of this.others.values()) decoder.free?.();
    this.others.clear();
  }

  private check(): void {
    if (this.freed) throw new EngineError("the game was freed");
  }
}

export class WasmBackend implements SimBackend {
  private readonly maps = new Map<string, Promise<WasmMap>>();

  constructor(
    private readonly engine: GameEngine,
    private readonly decoders: () => ViewDecoder,
    /** the map's tick-0 state and briefing (the worker has it from the page, which has it from the server) */
    private readonly loadMap: (settings: SimSettings, side: string, signal?: AbortSignal) => Promise<WasmMapSource>,
  ) {}

  prepare(settings: SimSettings, { side = "blue", signal }: { side?: string; signal?: AbortSignal } = {}): Promise<MapInfo> {
    const key = `${mapKey(settings)}-${side}`;
    let map = this.maps.get(key);
    if (!map) {
      map = this.loadMap(settings, side, signal).then((source) => {
        // a duel's map has both sides' seats: the side asked for's
        const seat: WasmSeat = source.rival?.side === side ? source.rival : source;
        return {
          key: source.key,
          side: seat.side,
          player: seat.player,
          context: buildBattleContext(BriefingSchema.parse(seat.briefing)),
          source,
        };
      });
      map.catch(() => this.maps.delete(key));
      this.maps.set(key, map);
    }
    return map;
  }

  /** A battle started afresh from an edited scenario with its recording's seed (a 64-bit seed: a BigInt; a number if the engine wants one). */
  private fresh(source: WasmMapSource): EngineBattle {
    const seed = seedOf(source.replay);
    try {
      return new this.engine.Battle(source.scenario, seed);
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      return new this.engine.Battle(source.scenario, Number(seed) as unknown as bigint);
    }
  }

  async open(map: MapInfo): Promise<WasmGame> {
    const source = (map as WasmMap).source;
    if (!source) throw new Error(`the map ${map.key} was not prepared by this backend`);
    let battle: EngineBattle;
    try {
      battle = source.fresh ? this.fresh(source) : this.engine.Battle.resume(source.scenario, source.replay, source.tick);
    } catch (error) {
      // most often: the site was updated and the map was made by the previous build's command line
      throw new EngineError(
        `Armata's engine refused the map ${map.key}: ${error instanceof Error ? error.message : String(error)}. ` +
          "armata.game has most likely updated its game: the server needs its simulation fetched again " +
          "(npm run armata:fetch -- --sim), then try again (reload this page if it still refuses).",
      );
    }
    return new WasmGame(this.engine, battle, this.decoders(), map.side, this.decoders);
  }
}
