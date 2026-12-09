import { describe, expect, it } from "vitest";
import { rawSampleViews, sampleBriefing, sampleContext } from "@/lib/armata/fixtures";
import { EngineError, WasmBackend, type EngineBattle, type GameEngine, type WasmMapSource } from "@/lib/armata/sim/wasm";
import { playEpisode } from "@/lib/armata/sim/episode";
import { ScriptedCommander } from "@/lib/armata/commanders/scripted";
import type { ViewDecoder } from "@/lib/armata/view-decoder";

/** A fake engine: a battle that counts ticks, ends at `endAt`, and publishes `[tick]` as its words. */
function fakeEngine({ endAt = Infinity, refuse = false } = {}) {
  const memory = new WebAssembly.Memory({ initial: 1 });
  const calls = { orders: [] as unknown[][], resumed: [] as unknown[][], fresh: [] as unknown[][], freed: 0, published: [] as string[] };
  const make = (tick: number): EngineBattle => {
    let now = tick;
    return {
      tick: () => now,
      finished: () => now >= endAt,
      digest: () => `d${now}`,
      step: () => void (now += 1),
      accept_order: (side, player, order, queued) => {
        calls.orders.push([side, player, JSON.parse(order), queued]);
        return JSON.stringify({ seq: calls.orders.length, applied_tick: now + 1, error: null });
      },
      publish: (side) => {
        calls.published.push(side);
        new Uint32Array(memory.buffer, 64, 1)[0] = now;
        return 1;
      },
      publication_ptr: () => 64,
      observation_layout: () => "layout-1",
      free: () => void (calls.freed += 1),
    };
  };
  class Battle {
    constructor(scenario: string, seed: bigint) {
      calls.fresh.push([scenario, seed]);
      return make(0) as unknown as Battle;
    }
    static resume(scenario: string, replay: string, tick: number): EngineBattle {
      if (refuse) throw new Error("the state was made by another build");
      calls.resumed.push([scenario, replay, tick]);
      return make(tick);
    }
  }
  const engine: GameEngine = { memory, Battle: Battle as unknown as GameEngine["Battle"] };
  return { engine, calls };
}

/** A fake decoder: the view is the sample's, at the tick it was last given. */
function fakeDecoder(log: string[]): ViewDecoder {
  let tick: number | null = null;
  return {
    open: (layout) => void log.push(`open ${layout}`),
    decode: (words) => {
      tick = words[0]!;
      return true;
    },
    plainView: () => (tick === null ? null : { ...(rawSampleViews[1] as object), tick }),
    free: () => void log.push("free"),
  };
}

const source: WasmMapSource = {
  key: "seed-7-small-mixed",
  side: "blue",
  player: "blue-1",
  scenario: "{}",
  replay: '{"accepted":[]}',
  tick: 0,
  briefing: sampleBriefing,
};

describe("WasmBackend (Armata's engine in memory)", () => {
  it("prepares a map once (its context from the briefing) and resumes a fresh battle per game", async () => {
    const { engine, calls } = fakeEngine();
    let loads = 0;
    const backend = new WasmBackend(engine, () => fakeDecoder([]), async (settings, side) => {
      loads += 1;
      expect(settings).toEqual({ map: { seed: "7" } });
      expect(side).toBe("blue");
      return source;
    });
    const map = await backend.prepare({ map: { seed: "7" } });
    expect(await backend.prepare({ map: { seed: "7" } })).toBe(map);
    expect(loads).toBe(1);
    expect(map).toMatchObject({ key: "seed-7-small-mixed", player: "blue-1", side: "blue" });
    expect(map.context).toEqual(sampleContext());

    await backend.open(map);
    await backend.open(map);
    expect(calls.resumed).toEqual([
      ["{}", '{"accepted":[]}', 0],
      ["{}", '{"accepted":[]}', 0],
    ]);
  });

  it("starts an edited map afresh from its scenario and its recording's seed, rather than resuming the recording (#733)", async () => {
    const { engine, calls } = fakeEngine();
    const edited: WasmMapSource = { ...source, scenario: '{"edited":true}', replay: '{"seed":20260925,"accepted":[]}', fresh: true };
    const backend = new WasmBackend(engine, () => fakeDecoder([]), async () => edited);
    const map = await backend.prepare({ map: { seed: "7" } });
    await backend.open(map);
    expect(calls.resumed).toEqual([]);
    expect(calls.fresh).toEqual([['{"edited":true}', BigInt(20260925)]]);
  });

  it("admits orders, runs the ticks, and answers the side's decoded view with the acks", async () => {
    const { engine, calls } = fakeEngine();
    const log: string[] = [];
    const backend = new WasmBackend(engine, () => fakeDecoder(log), async () => source);
    const game = await backend.open(await backend.prepare({ map: { seed: "7" } }));
    expect(log).toEqual(["open layout-1"]);

    const first = await game.look();
    expect(first).toMatchObject({ tick: 0, digest: "d0", finished: false, acks: [], observation: { tick: 0 } });

    const next = await game.step([{ player: "blue-1", order: { kind: "ready" } }], 30);
    expect(calls.orders).toEqual([["blue", "blue-1", { kind: "ready" }, false]]);
    expect(next).toMatchObject({ tick: 30, digest: "d30", acks: [{ player: "blue-1", ack: { seq: 1, applied_tick: 1, error: null, refused: [] } }] });
    expect(next.observation).toMatchObject({ tick: 30 });
    expect(calls.published.every((side) => side === "blue")).toBe(true);

    // the other side's view: a decoder of its own, freed with the game as ours is (#416: a leak killed lab tabs)
    game.view("red");
    game.free();
    game.free();
    expect(calls.freed).toBe(1);
    expect(log.filter((line) => line === "free")).toHaveLength(2);
    await expect(game.look()).rejects.toBeInstanceOf(EngineError);
  });

  it("a duel's map (#416): each side's seat (player, briefing), and orders admitted for the side they name", async () => {
    const { engine, calls } = fakeEngine();
    const duel = { ...source, key: "seed-7-small-mixed-duel", rival: { side: "red", player: "red-1", briefing: sampleBriefing } };
    const backend = new WasmBackend(engine, () => fakeDecoder([]), async () => duel);
    const blue = await backend.prepare({ map: { seed: "7" } }, { side: "blue" });
    const red = await backend.prepare({ map: { seed: "7" } }, { side: "red" });
    expect(blue).toMatchObject({ side: "blue", player: "blue-1" });
    expect(red).toMatchObject({ side: "red", player: "red-1" });
    const game = await backend.open(blue);
    await game.step(
      [
        { player: "blue-1", order: { kind: "ready" } },
        { player: "red-1", order: { kind: "ready" }, side: "red" },
      ],
      1,
    );
    expect(calls.orders.map(([side, player]) => `${side} ${player}`)).toEqual(["blue blue-1", "red red-1"]);
  });

  it("stops at the battle's end, and plays a whole episode", async () => {
    const { engine } = fakeEngine({ endAt: 45 });
    const backend = new WasmBackend(engine, () => fakeDecoder([]), async () => source);
    const map = await backend.prepare({ map: { seed: "7" } });
    const game = await backend.open(map);
    expect(await game.step([], 100)).toMatchObject({ tick: 45, finished: true });

    const result = await playEpisode({ game: await backend.open(map), map, commander: new ScriptedCommander(), decideEveryS: 1, maxS: 10 });
    expect(result).toMatchObject({ ticks: 45, finished: true });
    expect(result.decisions).toBeGreaterThan(0);
  });

  it("decodes another side's view with that side's own decoder, opened once (the battle movie)", async () => {
    const { engine, calls } = fakeEngine();
    const opened: string[] = [];
    const backend = new WasmBackend(engine, () => fakeDecoder(opened), async () => source);
    const map = await backend.prepare({ map: { seed: "7" } });
    const game = await backend.open(map);
    await game.step([], 5);
    calls.published.length = 0;
    expect(game.view("red")).toMatchObject({ tick: 5 });
    await game.step([], 3);
    expect(game.view("red")).toMatchObject({ tick: 8 });
    expect(game.view("blue")).toMatchObject({ tick: 8 });
    expect(calls.published).toEqual(["red", "blue", "red", "blue"]);
    // ours at open, red's at its first view: one each
    expect(opened).toEqual(["open layout-1", "open layout-1"]);
  });

  it("says when the engine refuses the map (most often: the site was updated since the map was made)", async () => {
    const backend = new WasmBackend(fakeEngine({ refuse: true }).engine, () => fakeDecoder([]), async () => source);
    const map = await backend.prepare({ map: { seed: "7" } });
    await expect(backend.open(map)).rejects.toThrow(/refused the map seed-7-small-mixed: the state was made by another build/);
  });

  it("forgets a map that failed to load, so the next game asks again", async () => {
    let attempt = 0;
    const backend = new WasmBackend(fakeEngine().engine, () => fakeDecoder([]), async () => {
      attempt += 1;
      if (attempt === 1) throw new Error("HTTP 503");
      return source;
    });
    await expect(backend.prepare({ map: { seed: "7" } })).rejects.toThrow("HTTP 503");
    await expect(backend.prepare({ map: { seed: "7" } })).resolves.toMatchObject({ key: "seed-7-small-mixed" });
  });
});
