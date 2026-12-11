import { EngineError, type EngineBattle, type GameEngine } from "@/lib/armata/sim/wasm";

/**
 * armata.game's engine since 2026-12-10: its battle is behind a `Session`, one call taking a request and answering
 * bytes (its own worker, `assets/worker-*.js`, wraps it the same way). A request: the object's handle (0: a class's
 * static, `Battle.new`, `Battle.resume`), the method's name, its arguments; an answer: a status (0 done, 1 refused,
 * 2 failed) and its values. Values are tagged: 0 nothing, 1 a boolean, 2 a number (f64), 3 a u64 (a BigInt), 4 text,
 * 5 a typed array (words: f32, u32 or i32 alike), 6 an object's handle. Little-endian throughout.
 *
 * `sessionEngine` makes of it the engine the rest reads (`GameEngine`, `EngineBattle`): the battle's methods as
 * before, but a tick is `tick(ticks, seats, sides, …)`, which steps and answers `[tick, finished, seated, digest?,
 * ...publications]`, and a side's publication is its words, handed over (no pointer into the engine's memory).
 */

/** What the engine's module gives: a session to call, and what answers once a call has crashed it (`aborted`). */
export interface SessionModule {
  Session: new () => { call(request: Uint8Array): Uint8Array };
  aborted?: (request: Uint8Array) => Uint8Array;
}

const U64 = BigInt(2) ** BigInt(64);
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

/** An object the engine holds (a battle), by its handle. */
export class Handle {
  constructor(readonly id: number) {}
}

export type WireValue = null | undefined | boolean | number | bigint | string | Float32Array | Uint32Array | Int32Array | Handle;

class Writer {
  private bytes = new Uint8Array(256);
  private view = new DataView(this.bytes.buffer);
  private length = 0;

  private reserve(count: number): number {
    const at = this.length;
    if (at + count > this.bytes.length) {
      const grown = new Uint8Array(Math.max(this.bytes.length * 2, at + count));
      grown.set(this.bytes.subarray(0, at));
      this.bytes = grown;
      this.view = new DataView(grown.buffer);
    }
    this.length += count;
    return at;
  }

  // (each write reserves first, then writes through `bytes` and `view` as they are after it: `reserve` may replace
  // them, and `this.view.setUint32(this.reserve(4), …)` reads `this.view` before `reserve` runs: the write would land
  // in the buffer it replaced)
  u8(value: number) {
    const at = this.reserve(1);
    this.view.setUint8(at, value);
  }

  u32(value: number) {
    const at = this.reserve(4);
    this.view.setUint32(at, value, true);
  }

  text(value: string) {
    this.u8(4);
    const lengthAt = this.reserve(4);
    const encoded = encoder.encode(value);
    const at = this.reserve(encoded.length);
    this.bytes.set(encoded, at);
    this.view.setUint32(lengthAt, encoded.length, true);
  }

  value(value: WireValue) {
    if (value === null || value === undefined) this.u8(0);
    else if (typeof value === "boolean") {
      this.u8(1);
      this.u8(value ? 1 : 0);
    } else if (typeof value === "number") {
      this.u8(2);
      const at = this.reserve(8);
      this.view.setFloat64(at, value, true);
    } else if (typeof value === "bigint") {
      if (value < BigInt(0) || value >= U64) throw new RangeError(`${value} is not a u64`);
      this.u8(3);
      const at = this.reserve(8);
      this.view.setBigUint64(at, value, true);
    } else if (typeof value === "string") this.text(value);
    else if (value instanceof Handle) {
      this.u8(6);
      this.u32(value.id);
    } else {
      this.u8(5);
      this.u32(value.length);
      const at = this.reserve(value.byteLength);
      this.bytes.set(new Uint8Array(value.buffer, value.byteOffset, value.byteLength), at);
    }
  }

  done(): Uint8Array {
    return this.bytes.subarray(0, this.length);
  }
}

class Reader {
  at = 1;
  private readonly view: DataView;

  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  value(): WireValue {
    const tag = this.view.getUint8(this.at++);
    switch (tag) {
      case 0:
        return undefined;
      case 1:
        return this.view.getUint8(this.at++) === 1;
      case 2:
        this.at += 8;
        return this.view.getFloat64(this.at - 8, true);
      case 3:
        this.at += 8;
        return this.view.getBigUint64(this.at - 8, true);
      case 4: {
        const length = this.view.getUint32(this.at, true);
        const start = this.at + 4;
        this.at = start + length;
        return decoder.decode(this.bytes.subarray(start, start + length));
      }
      case 5: {
        const count = this.view.getUint32(this.at, true);
        const start = this.bytes.byteOffset + this.at + 4;
        this.at += 4 + count * 4;
        // copied out: the answer's bytes may be the engine's own
        return new Float32Array(this.bytes.buffer.slice(start, start + count * 4));
      }
      case 6:
        this.at += 4;
        return new Handle(this.view.getUint32(this.at - 4, true));
      default:
        throw new TypeError(`no value has the tag ${tag}`);
    }
  }
}

/** A request on the wire: the handle, the method's name, its arguments. */
export function encodeRequest(handle: number, method: string, args: readonly WireValue[]): Uint8Array {
  const writer = new Writer();
  writer.u32(handle);
  writer.text(method);
  for (const arg of args) writer.value(arg);
  return writer.done();
}

/** An answer on the wire: its status and its values. */
export function decodeAnswer(bytes: Uint8Array): { status: number; values: WireValue[] } {
  const reader = new Reader(bytes);
  const values: WireValue[] = [];
  while (reader.at < bytes.length) values.push(reader.value());
  return { status: bytes[0]!, values };
}

/** (tests) an answer as the engine writes it */
export function encodeAnswer(status: number, values: readonly WireValue[]): Uint8Array {
  const writer = new Writer();
  writer.u8(status);
  for (const value of values) writer.value(value);
  return writer.done();
}

/** The engine refused a call (an order not for this player, a unit not offered…): `reason` its word for why. */
export class EngineRefused extends EngineError {
  constructor(
    message: string,
    readonly reason: string,
  ) {
    super(message);
  }
}

/** One call on the session: its value (or values), or the engine's refusal or failure as an error. */
export type SessionCall = (handle: number, method: string, args: readonly WireValue[]) => WireValue | WireValue[];

export function sessionCaller(module: SessionModule): SessionCall {
  const session = new module.Session();
  let crashed = false;
  return (handle, method, args) => {
    const request = encodeRequest(handle, method, args);
    let answer: Uint8Array;
    if (!crashed) {
      try {
        answer = session.call(request);
      } catch (error) {
        // a panic poisons the module: every later call answers through `aborted`
        if (!(error instanceof WebAssembly.RuntimeError) || !module.aborted) throw error;
        crashed = true;
        answer = module.aborted(request);
      }
    } else answer = module.aborted!(request);
    const { status, values } = decodeAnswer(answer);
    if (status === 0) return values.length > 1 ? values : values[0];
    if (status === 1) throw new EngineRefused(`Armata's engine refused ${method}: ${String(values[0])}`, String(values[0]));
    throw new EngineError(`Armata's engine failed ${method}: ${String(values[0])}`);
  };
}

/**
 * A battle's `tick` as armata.game's builds take it, the newest first: no seats of the page's, no publications asked.
 * - since the build of 2026-12-11 (evening, #926): (ticks, the sides to publish, a pending advance, a publication every
 *   tick): the page's seats moved to the battle's authority loop; its command line ticks as `tick(n, "", false, false)`;
 * - the build of 2026-12-11 (night): (ticks, the page's own seats, the sides to publish, a pending advance, a publication
 *   every tick).
 * The site's build changes under an open page (its module is loaded live): a refusal for its arguments tries the next.
 */
export const TICK_ARGS: readonly ((ticks: number) => WireValue[])[] = [
  (ticks) => [ticks, "", false, false],
  (ticks) => [ticks, false, "", false, false],
];

/** A battle behind the session, as the rest reads one (`EngineBattle`): a step is a tick of one. */
class SessionBattle implements EngineBattle {
  private now: { tick: number; finished: boolean } | null = null;

  constructor(
    private readonly call: SessionCall,
    private readonly handle: Handle,
  ) {}

  private method(name: string, ...args: WireValue[]): WireValue | WireValue[] {
    return this.call(this.handle.id, name, args);
  }

  /** which of `TICK_ARGS` this engine takes (found on the first tick it refuses for its arguments) */
  private tickForm = 0;

  /** `ticks` more (0: where it is); no seats of the page's, no publications asked */
  private advance(ticks: number): { tick: number; finished: boolean } {
    let answer: WireValue | WireValue[];
    for (;;) {
      try {
        answer = this.method("tick", ...TICK_ARGS[this.tickForm]!(ticks));
        break;
      } catch (error) {
        // another build's arguments ("`tick` takes text as argument 2, not a flag"): the next form, else the refusal
        if (!(error instanceof EngineRefused) || !/argument/.test(error.reason) || this.tickForm + 1 >= TICK_ARGS.length) throw error;
        this.tickForm += 1;
      }
    }
    const [tick, finished] = Array.isArray(answer) ? answer : [answer];
    this.now = { tick: Number(tick), finished: finished === true };
    return this.now;
  }

  tick(): number {
    return (this.now ?? this.advance(0)).tick;
  }

  finished(): boolean {
    return (this.now ?? this.advance(0)).finished;
  }

  step(): void {
    this.advance(1);
  }

  digest(): string {
    return String(this.method("digest"));
  }

  /** the ack; an order the engine refuses outright is an ack with its reason, as the battle before answered one */
  accept_order(side: string, player: string, order: string, queued: boolean): string {
    try {
      return String(this.method("accept_order", side, player, order, queued));
    } catch (error) {
      if (!(error instanceof EngineRefused)) throw error;
      return JSON.stringify({ error: { reason: error.reason }, refused: [] });
    }
  }

  words(side: string): Uint32Array {
    const words = this.method("publish", side);
    if (!(words instanceof Float32Array)) throw new EngineError(`Armata's engine published no words for ${side}`);
    return new Uint32Array(words.buffer, words.byteOffset, words.length);
  }

  publish(side: string): number {
    return this.words(side).length;
  }

  publication_ptr(): number {
    throw new EngineError("Armata's engine hands its publications over (words): no pointer into its memory");
  }

  observation_layout(): string {
    return String(this.method("observation_layout"));
  }

  /** never throws (a crashed engine answers every call with a failure): what frees the battle frees the rest after it */
  free(): void {
    try {
      this.method("free");
    } catch {
      // the engine is gone with the battle in it
    }
  }
}

/** The engine the rest reads, on a session: `Battle.resume` and `new Battle` as before. */
export function sessionEngine(call: SessionCall, memory: WebAssembly.Memory): GameEngine {
  const battleOf = (answer: WireValue | WireValue[]) => {
    if (!(answer instanceof Handle)) throw new EngineError("Armata's engine answered no battle");
    return new SessionBattle(call, answer);
  };
  // (`Battle.new` takes its seed as a number on the session: "takes a number as argument 2, not an integer")
  const Battle = function (this: unknown, scenario: string, seed: bigint) {
    return battleOf(call(0, "Battle.new", [scenario, Number(seed)]));
  } as unknown as GameEngine["Battle"];
  (Battle as { resume: GameEngine["Battle"]["resume"] }).resume = (scenario, replay, tick) => battleOf(call(0, "Battle.resume", [scenario, replay, tick]));
  return { Battle, memory };
}
