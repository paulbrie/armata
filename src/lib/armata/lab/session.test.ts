import { describe, expect, it } from "vitest";
import { decodeAnswer, encodeAnswer, encodeRequest, Handle, sessionCaller, sessionEngine, type SessionModule, type WireValue } from "./session";

/** A request as the engine reads it: its handle, its method, its arguments. */
function readRequest(bytes: Uint8Array): { handle: number; method: string; args: WireValue[] } {
  const handle = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
  // (the values after the handle read as an answer's, past a status byte)
  const { values } = decodeAnswer(new Uint8Array([0, ...bytes.subarray(4)]));
  return { handle, method: String(values[0]), args: values.slice(1) };
}

/** A fake engine behind a session: one battle (handle 7), a tick counter, ten ticks long. */
function fakeModule(log: { handle: number; method: string; args: WireValue[] }[], options: { crash?: boolean; tickArgs?: number } = {}): SessionModule {
  let tick = 0;
  return {
    Session: class {
      call(request: Uint8Array): Uint8Array {
        const call = readRequest(request);
        log.push(call);
        if (options.crash && call.method === "digest") throw new WebAssembly.RuntimeError("unreachable");
        switch (call.method) {
          case "Battle.resume":
          case "Battle.new":
            return encodeAnswer(0, [new Handle(7)]);
          case "tick":
            // a build's own arguments: 4 (the 2026-12-11 evening build: text second) or 5 (the night's: a flag second)
            if ((options.tickArgs ?? 4) === 4 && typeof call.args[1] !== "string") return encodeAnswer(1, ["`tick` takes text as argument 2, not a flag"]);
            if (options.tickArgs === 3) return encodeAnswer(1, ["`tick` takes text as argument 2, not a flag"]);
            if (options.tickArgs === 5 && typeof call.args[1] !== "boolean") return encodeAnswer(1, ["`tick` takes a flag as argument 2, not text"]);
            tick += Number(call.args[0]);
            return encodeAnswer(0, [tick, tick >= 10, "[]"]);
          case "publish":
            return encodeAnswer(0, [new Float32Array(new Uint32Array([1, 2, 0xffffffff]).buffer)]);
          case "accept_order":
            return call.args[1] === "nobody" ? encodeAnswer(1, ["wrong_player"]) : encodeAnswer(0, [JSON.stringify({ error: null, applied_tick: tick })]);
          case "observation_layout":
            return encodeAnswer(0, ['{"layout":1}']);
          case "digest":
            return encodeAnswer(0, ["abc"]);
          case "free":
            return encodeAnswer(0, []);
          default:
            return encodeAnswer(2, [`no method ${call.method}`]);
        }
      }
    },
    aborted: () => encodeAnswer(2, ["the engine crashed"]),
  };
}

const memory = {} as WebAssembly.Memory;

describe("armata.game's engine behind a session (2026-12-10)", () => {
  it("writes and reads every value the wire carries", () => {
    const values: WireValue[] = [undefined, true, false, 1.5, BigInt("18446744073709551615"), "héllo", new Float32Array([1, 2.5]), new Handle(3)];
    const { status, values: back } = decodeAnswer(encodeAnswer(0, values));
    expect(status).toBe(0);
    expect(back.slice(0, 6)).toEqual([undefined, true, false, 1.5, BigInt("18446744073709551615"), "héllo"]);
    expect([...(back[6] as Float32Array)]).toEqual([1, 2.5]);
    expect(back[7]).toEqual(new Handle(3));
    expect(readRequest(encodeRequest(9, "tick", [1, false, "", false]))).toEqual({ handle: 9, method: "tick", args: [1, false, "", false] });
  });

  it("carries values far past its first buffer (a scenario is megabytes): each write lands after the buffer grows", () => {
    const scenario = `{"map":"${"x".repeat(3_000_000)}é"}`;
    const words = new Float32Array(100_000).map((_, k) => k);
    const request = readRequest(encodeRequest(0, "Battle.resume", [scenario, 1.25, BigInt(7), words, "after"]));
    expect(request.args[0]).toBe(scenario);
    expect(request.args.slice(1, 3)).toEqual([1.25, BigInt(7)]);
    expect((request.args[3] as Float32Array)[99_999]).toBe(99_999);
    expect(request.args[4]).toBe("after");
    // every kind of value written just as the buffer had to grow
    const many = Array.from({ length: 40 }, (_, k) => "y".repeat(200 + k * 97));
    expect(readRequest(encodeRequest(3, "m", many)).args).toEqual(many);
    for (const value of [2.5, BigInt(9), true, new Handle(5)]) expect(readRequest(encodeRequest(1, "z".repeat(244), [value])).args).toEqual([value]);
    expect(readRequest(encodeRequest(1 << 30, "z".repeat(244), [])).handle).toBe(1 << 30);
  });

  it("plays a battle as the rest reads one: resumed, stepped a tick at a time, its words handed over, orders acked", () => {
    const log: { handle: number; method: string; args: WireValue[] }[] = [];
    const engine = sessionEngine(sessionCaller(fakeModule(log)), memory);
    const battle = engine.Battle.resume("{scenario}", "{replay}", 0);
    expect(log[0]).toEqual({ handle: 0, method: "Battle.resume", args: ["{scenario}", "{replay}", 0] });
    expect(battle.observation_layout()).toBe('{"layout":1}');
    expect(battle.tick()).toBe(0);
    for (let n = 0; n < 12 && !battle.finished(); n++) battle.step();
    expect(battle.tick()).toBe(10);
    expect(battle.finished()).toBe(true);
    // a step is one tick, on the battle's handle, with no seats nor publications asked
    expect(log.filter((call) => call.method === "tick").at(-1)).toEqual({ handle: 7, method: "tick", args: [1, "", false, false] });
    // the words as they were written (a word that isn't a float survives)
    expect([...battle.words!("blue")]).toEqual([1, 2, 0xffffffff]);
    expect(battle.publish("blue")).toBe(3);
    expect(JSON.parse(battle.accept_order("blue", "blue-1", "{}", false))).toEqual({ error: null, applied_tick: 10 });
    expect(battle.digest()).toBe("abc");
    battle.free();
    expect(log.at(-1)).toMatchObject({ handle: 7, method: "free" });
    // a battle started afresh: `new Battle(scenario, seed)`, the seed sent as a number (the session refuses a u64)
    const fresh = new engine.Battle("{scenario}", BigInt(42));
    expect(fresh.tick()).toBe(10);
    expect(log.find((call) => call.method === "Battle.new")!.args).toEqual(["{scenario}", 42]);
  });

  it("ticks with the arguments of the build loaded: the newest first, the previous build's when it refuses them (#926)", () => {
    const log: { handle: number; method: string; args: WireValue[] }[] = [];
    const battle = sessionEngine(sessionCaller(fakeModule(log, { tickArgs: 5 })), memory).Battle.resume("{}", "{}", 0);
    expect(battle.tick()).toBe(0);
    battle.step();
    expect(battle.tick()).toBe(1);
    // refused once for its arguments, then the build's own every time after
    expect(log.filter((call) => call.method === "tick").map((call) => call.args.length)).toEqual([4, 5, 5]);
    // a build that takes neither: its refusal, once each form is tried
    const none = sessionEngine(sessionCaller(fakeModule([], { tickArgs: 3 })), memory).Battle.resume("{}", "{}", 0);
    expect(() => none.step()).toThrow(/refused tick: `tick` takes text as argument 2/);
    // a refusal that isn't about its arguments is the engine's to say, not a reason to try another form
    const ticks: number[] = [];
    const freed = sessionEngine(
      sessionCaller({
        Session: class {
          call(request: Uint8Array) {
            const call = readRequest(request);
            if (call.method !== "tick") return encodeAnswer(0, [new Handle(7)]);
            ticks.push(call.args.length);
            return encodeAnswer(1, ["the battle was freed"]);
          }
        },
      }),
      memory,
    ).Battle.resume("{}", "{}", 0);
    expect(() => freed.step()).toThrow(/refused tick: the battle was freed/);
    expect(ticks).toEqual([4]);
  });

  it("acks a refused order with its reason, says what the engine failed, and answers through `aborted` once it has crashed", () => {
    const log: { handle: number; method: string; args: WireValue[] }[] = [];
    const engine = sessionEngine(sessionCaller(fakeModule(log, { crash: true })), memory);
    const battle = engine.Battle.resume("{}", "{}", 0);
    // an order refused outright: an ack with its reason, as the battle before answered one (play goes on)
    expect(JSON.parse(battle.accept_order("blue", "nobody", "{}", false))).toEqual({ error: { reason: "wrong_player" }, refused: [] });
    expect(() => battle.digest()).toThrow(/failed digest: the engine crashed/);
    // crashed: every call after it answers through `aborted`, without calling the session again
    const calls = log.length;
    expect(() => battle.observation_layout()).toThrow(/the engine crashed/);
    expect(log.length).toBe(calls);
    // and freeing the battle doesn't throw (what frees it frees its decoders next)
    expect(() => battle.free()).not.toThrow();
  });
});
