import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { rawSampleViews, sampleBriefing, sampleContext } from "@/lib/armata/fixtures";
import { ArmataSim, CliBackend, DEFAULT_SIM_BIN, mapKey, mapsDirFor, SimFailedError, type SimRunner } from "@/lib/armata/sim/cli";
import { playDuel, playEpisode } from "@/lib/armata/sim/episode";
import type { MapInfo, SimGame } from "@/lib/armata/sim/types";
import { ScriptedCommander } from "@/lib/armata/commanders/scripted";
import type { SimTickResult } from "@/schemas/armata/sim";

const dirs: string[] = [];
afterAll(async () => Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true }))));
const scratch = async () => {
  const dir = await mkdtemp(join(tmpdir(), "armata-sim-test-"));
  dirs.push(dir);
  return dir;
};

describe("ArmataSim (the command line)", () => {
  it("builds each command's arguments, sends orders on stdin, parses the line it prints", async () => {
    const calls: { args: string[]; stdin?: string }[] = [];
    const run: SimRunner = async (args, stdin) => {
      calls.push({ args, stdin });
      if (args[0] === "new") return `{"tick":0,"digest":"b0","players":[{"id":"blue-1","side":"blue","controller":"human"}]}\n`;
      if (args[0] === "briefing") return JSON.stringify({ api: 1 });
      return `{"tick":31,"digest":"x","finished":false,"acks":[{"player":"blue-1","ack":{"seq":1,"applied_tick":1,"error":null,"refused":[]}}]}\n`;
    };
    const sim = new ArmataSim(run);
    await expect(sim.newBattle("b.json", { settings: { map: { seed: "7" } }, humans: ["red"] })).resolves.toMatchObject({ players: [{ id: "blue-1" }] });
    await expect(sim.briefing("b.json", "blue-1")).resolves.toEqual({ api: 1 });
    const result = await sim.tick("b.json", { orders: [{ player: "blue-1", order: { kind: "ready" } }], ticks: 30, observe: "blue" });
    expect(result.acks[0]!.ack.error).toBeNull();
    await sim.tick("b.json", { ticks: 0 });

    expect(calls.map((call) => call.args)).toEqual([
      ["new", "--out", "b.json", "--settings", '{"map":{"seed":"7"}}', "--human", "red"],
      ["briefing", "b.json", "blue-1"],
      ["tick", "b.json", "--orders", "-", "--ticks", "30", "--observe", "blue"],
      ["tick", "b.json", "--ticks", "0"],
    ]);
    expect(JSON.parse(calls[2]!.stdin!)).toEqual([{ player: "blue-1", order: { kind: "ready" }, queued: false }]);
    expect(calls[3]!.stdin).toBeUndefined();
  });

  it("names a map by its seed, size and type", () => {
    expect(mapKey({ map: { seed: "12" } })).toBe("seed-12-small-mixed");
    expect(mapKey({})).toBe("seed-default-small-mixed");
    // the built-in AI's level is part of the battle: easy is what a battle made without one gets
    expect(mapKey({ map: { seed: "12" }, difficulty: "easy" })).toBe("seed-12-small-mixed");
    expect(mapKey({ map: { seed: "12" }, difficulty: "hard" })).toBe("seed-12-small-mixed-hard");
    // #945: the sides' armies, when not Armata's own (blue US, red Eastern)
    expect(mapKey({ map: { seed: "12" }, factions: { blue: "us", red: "eastern" } })).toBe("seed-12-small-mixed");
    expect(mapKey({ map: { seed: "12" }, difficulty: "hard", factions: { blue: "europe" } })).toBe("seed-12-small-mixed-hard-blue-europe");
    // #967: red's own is Russia since armata.game's api 3 build
    expect(mapKey({ map: { seed: "12" }, factions: { blue: "russia", red: "russia" } })).toBe("seed-12-small-mixed-blue-russia");
    expect(mapKey({ map: { seed: "12" }, factions: { red: "china" } })).toBe("seed-12-small-mixed-red-china");
  });

  it("says why a command failed", () => {
    expect(new SimFailedError(["tick", "x"], "warn\nstate was made by another build\n").message).toMatch(/armata tick failed: .*another build/);
  });
});

describe("mapsDirFor", () => {
  it("keeps each simulation build's maps apart: a binary fetched again starts a fresh cache", async () => {
    const root = await scratch();
    const bin = join(root, "armata");
    await writeFile(bin, "build one");
    await utimes(bin, new Date("2026-12-04T22:57:00Z"), new Date("2026-12-04T22:57:00Z"));
    const first = mapsDirFor(root, bin);
    expect(first.startsWith(join(root, "maps", "build-"))).toBe(true);
    expect(mapsDirFor(root, bin)).toBe(first);
    await writeFile(bin, "build two");
    await utimes(bin, new Date("2026-12-05T15:05:00Z"), new Date("2026-12-05T15:05:00Z"));
    expect(mapsDirFor(root, bin)).not.toBe(first);
    expect(() => mapsDirFor(root, join(root, "none"))).toThrow();
  });
});

describe("CliBackend", () => {
  it("makes a map once, then copies it for each game, and plays a game in its own file", async () => {
    const root = await scratch();
    const made: string[] = [];
    const run: SimRunner = async (args) => {
      if (args[0] === "new") {
        made.push(args[2]!);
        await writeFile(args[2]!, '{"tick":0}');
        return '{"tick":0,"digest":"d","players":[]}';
      }
      if (args[0] === "briefing") return JSON.stringify(sampleBriefing);
      return JSON.stringify({ tick: 0, digest: "d", finished: false, acks: [], observation: rawSampleViews[1] });
    };
    const backend = new CliBackend(new ArmataSim(run), { mapsDir: join(root, "maps"), workDir: join(root, "work") });
    const [a, b] = await Promise.all([backend.prepare({ map: { seed: "5" } }), backend.prepare({ map: { seed: "5" } })]);
    expect(a).toBe(b);
    expect(made).toEqual([join(root, "maps", "seed-5-small-mixed-blue.json.part")]);
    expect(a).toMatchObject({ key: "seed-5-small-mixed", player: "blue-1", side: "blue" });
    expect(a.context.objectives).toHaveLength(3);

    // another backend on the same folder finds the map made
    const again = new CliBackend(new ArmataSim(run), { mapsDir: join(root, "maps"), workDir: join(root, "work") });
    await again.prepare({ map: { seed: "5" } });
    expect(made).toHaveLength(1);

    const game = await backend.open(a, 3);
    expect(await readFile(join(root, "work", "game-3.json"), "utf8")).toBe('{"tick":0}');
    await expect(game.look()).resolves.toMatchObject({ tick: 0 });
  });

  it("makes a duel's map (#416): both sides human, no difficulty, red's briefing beside blue's", async () => {
    const root = await scratch();
    const calls: string[][] = [];
    const run: SimRunner = async (args) => {
      calls.push(args);
      if (args[0] === "new") {
        await writeFile(args[2]!, '{"tick":0}');
        return '{"tick":0,"digest":"d","players":[]}';
      }
      return JSON.stringify(sampleBriefing);
    };
    const backend = new CliBackend(new ArmataSim(run), { mapsDir: join(root, "maps"), workDir: join(root, "work") });
    const map = await backend.prepare({ map: { seed: "5" }, difficulty: "hard" }, { duel: true });
    expect(await backend.prepare({ map: { seed: "5" } }, { duel: true })).toBe(map);
    const made = calls.find((args) => args[0] === "new")!;
    expect(made.slice(0, 3)).toEqual(["new", "--out", join(root, "maps", "seed-5-small-mixed-duel.json.part")]);
    expect(made.join(" ")).toMatch(/--human blue --human red$/);
    expect(made.join(" ")).not.toMatch(/hard/);
    expect(calls.filter((args) => args[0] === "briefing").map((args) => args[2])).toEqual(["blue-1", "red-1"]);
    expect(map).toMatchObject({ key: "seed-5-small-mixed-duel", side: "blue", player: "blue-1", rival: { side: "red", player: "red-1" } });
  });
});

/** A simulation stand-in: the docs' sample view at every step, a clock running `ticks` on, a result at the end. */
function fakeGame(endAt: number | null = null): SimGame & { sent: { tick: number; kinds: string[] }[] } {
  let tick = 0;
  const sent: { tick: number; kinds: string[] }[] = [];
  const view = (): SimTickResult => {
    const observation = structuredClone(rawSampleViews[1]) as { tick: number; skirmish: { phase: string; result?: string } };
    observation.tick = tick;
    if (tick > 30) observation.skirmish.phase = "active";
    if (endAt !== null && tick >= endAt) observation.skirmish.result = "blue";
    return { tick, digest: "d", finished: endAt !== null && tick >= endAt, acks: [], observation };
  };
  return {
    sent,
    look: async () => view(),
    step: async (orders, ticks) => {
      sent.push({ tick, kinds: orders.map((item) => item.order.kind) });
      tick += ticks;
      const result = view();
      result.acks = orders.map((item) => ({ player: item.player, ack: { error: null, refused: [] } }));
      return result;
    },
  };
}

describe("playEpisode", () => {
  const map: MapInfo = { key: "m", context: { ...sampleContext(), tickHz: 30 }, player: "blue-1", side: "blue" };

  it("decides every n seconds until the time is up, readies in preparation, and judges the game as it stands", async () => {
    const game = fakeGame();
    const decided: string[] = [];
    const result = await playEpisode({
      game,
      map,
      commander: new ScriptedCommander(),
      decideEveryS: 10,
      maxS: 35,
      onDecision: (decision) => decided.push(decision.situation.phase),
    });
    expect(game.sent.map((step) => step.tick)).toEqual([0, 300, 600, 900]);
    expect(game.sent[0]!.kinds).toContain("ready");
    expect(game.sent[1]!.kinds).not.toContain("ready");
    expect(decided).toEqual(["preparation", "active", "active", "active"]);
    expect(result).toMatchObject({ ticks: 1050, timeS: 35, finished: false, result: null, decisions: 4, refused: 0 });
  });

  it("stops when the battle ends, with its result", async () => {
    const result = await playEpisode({ game: fakeGame(600), map, commander: new ScriptedCommander(), decideEveryS: 10, maxS: 600 });
    expect(result).toMatchObject({ finished: true, result: "won", ticks: 600, decisions: 2 });
  });

  it("with frames: steps between decisions in runs of frameEveryS, orders only at the decisions, the same game", async () => {
    const game = fakeGame();
    const frames: number[] = [];
    const result = await playEpisode({
      game,
      map,
      commander: new ScriptedCommander(),
      decideEveryS: 10,
      maxS: 25,
      frameEveryS: 4,
      onFrame: (step) => void frames.push(step.tick),
    });
    // a frame at the start, then every 4 s (120 ticks) and at each decision (every 300 ticks), up to 25 s
    expect(frames).toEqual([0, 120, 240, 300, 420, 540, 600, 720, 750]);
    const ordered = game.sent.filter((step) => step.kinds.length > 0).map((step) => step.tick);
    expect(ordered).toEqual([0, 300, 600]);
    expect(result).toMatchObject({ ticks: 750, timeS: 25, decisions: 3, refused: 0 });
  });

  it("stops when aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(playEpisode({ game: fakeGame(), map, commander: new ScriptedCommander(), signal: controller.signal })).rejects.toThrow();
  });
});

describe("playDuel", () => {
  const blue: MapInfo = { key: "m", context: { ...sampleContext(), tickHz: 30 }, player: "blue-1", side: "blue" };
  const red: MapInfo = { key: "m", context: { ...sampleContext(), tickHz: 30 }, player: "red-1", side: "red" };
  it("both commanders decide at the same ticks, their orders go in together, each its own side's; the result is ours", async () => {
    const game = fakeGame(600);
    const sides: string[][] = [];
    const step = game.step;
    game.step = (orders, ticks, signal) => {
      sides.push(orders.map((order) => `${order.player}:${order.side ?? "own"}`));
      return step(orders, ticks, signal);
    };
    const seen: string[] = [];
    const decided: number[] = [];
    const result = await playDuel({
      game,
      us: { map: blue, commander: new ScriptedCommander() },
      them: { map: red, commander: new ScriptedCommander() },
      view: (side) => {
        seen.push(side);
        return rawSampleViews[1];
      },
      decideEveryS: 10,
      maxS: 600,
      onDecision: (decision) => decided.push(decision.situation.tick),
    });
    expect(seen.every((side) => side === "red")).toBe(true);
    // the first decision: both ready (red on its own side's seat), then each decides again every 300 ticks
    expect(sides[0]).toContain("red-1:red");
    expect(sides[0]!.some((entry) => entry.startsWith("blue-1:own"))).toBe(true);
    expect(game.sent.map((entry) => entry.tick)).toEqual([0, 300]);
    expect(decided).toHaveLength(2);
    expect(result).toMatchObject({ finished: true, result: "won", decisions: 2 });
  });
});

// The real thing, when `npm run armata:fetch -- --sim` has put it here: a short game on a fresh map.
describe.runIf(existsSync(DEFAULT_SIM_BIN))("Armata's simulation (vendor/armata-sim)", () => {
  it(
    "plays a short game: a map made, the commander's orders admitted, the built-in AI on the other side",
    async () => {
      const root = await scratch();
      const backend = new CliBackend(ArmataSim.fromBinary(), { mapsDir: join(root, "maps"), workDir: join(root, "work") });
      const map = await backend.prepare({});
      expect(map.context.me).toMatchObject({ id: "blue-1", side: "blue" });
      expect(map.context.players.find((player) => player.side === "red")).toMatchObject({ controller: "active_ai" });
      const outcomes: string[] = [];
      const result = await playEpisode({
        game: await backend.open(map, 0),
        map,
        commander: new ScriptedCommander(),
        decideEveryS: 30,
        maxS: 90,
        onDecision: (decision) => outcomes.push(...decision.outcomes.map((outcome) => outcome.status)),
      });
      expect(result).toMatchObject({ ticks: 2700, finished: false, decisions: 3 });
      expect(outcomes).toContain("admitted");
      expect(result.own).toBeGreaterThan(0);
    },
    120_000,
  );
});
