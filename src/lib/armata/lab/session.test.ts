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
function fakeModule(log: { handle: number; method: string; args: WireValue[] }[], options: { crash?: boolean } = {}): SessionModule {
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
    expect(log.filter((call) => call.method === "tick").at(-1)).toEqual({ handle: 7, method: "tick", args: [1, false, "", false] });
    // the words as they were written (a word that isn't a float survives)
    expect([...battle.words!("blue")]).toEqual([1, 2, 0xffffffff]);
    expect(battle.publish("blue")).toBe(3);
    expect(JSON.parse(battle.accept_order("blue", "blue-1", "{}", false))).toEqual({ error: null, applied_tick: 10 });
    expect(battle.digest()).toBe("abc");
    battle.free();
    expect(log.at(-1)).toMatchObject({ handle: 7, method: "free" });
    // a battle started afresh: `new Battle(scenario, seed)`, the seed a u64
    const fresh = new engine.Battle("{scenario}", BigInt(42));
    expect(fresh.tick()).toBe(10);
    expect(log.find((call) => call.method === "Battle.new")!.args).toEqual(["{scenario}", BigInt(42)]);
  });

  it("says what the engine refused or failed, and answers through `aborted` once it has crashed", () => {
    const log: { handle: number; method: string; args: WireValue[] }[] = [];
    const engine = sessionEngine(sessionCaller(fakeModule(log, { crash: true })), memory);
    const battle = engine.Battle.resume("{}", "{}", 0);
    expect(() => battle.accept_order("blue", "nobody", "{}", false)).toThrow(/refused accept_order: wrong_player/);
    expect(() => battle.digest()).toThrow(/failed digest: the engine crashed/);
    // crashed: every call after it answers through `aborted`, without calling the session again
    const calls = log.length;
    expect(() => battle.observation_layout()).toThrow(/the engine crashed/);
    expect(log.length).toBe(calls);
  });
});
