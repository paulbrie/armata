import { describe, expect, it, vi } from "vitest";
import pino from "pino";
import { runAgent, type AgentRecorder, type BattleOutcome, type DecisionRecord } from "@/lib/armata/runner";
import type { ViewDecoder } from "@/lib/armata/decoder";
import { ScriptedCommander } from "@/lib/armata/commanders/scripted";
import type { Commander, DecisionInput } from "@/lib/armata/commanders/types";
import { encodeRecord } from "@/lib/armata/stream";
import { fakeServer, jsonReply, streamReply, type FakeRecord, type FakeRequest } from "@/lib/armata/fake-server.test-helper";
import { rawSampleViews, sampleBriefing } from "@/lib/armata/fixtures";
import { LiveStateSchema, type LiveState } from "@/schemas/entities/agent";

const LOBBY = "https://lobby.test";
const CREDENTIAL = "0123456789abcdef0123456789abcdef";
const ticket = { address: "https://battle.test", battle: "b1", player: "blue-1", side: "blue" };

function publication(tick: number): FakeRecord {
  const bytes = new Uint8Array(28);
  new DataView(bytes.buffer).setUint32(0, tick, true);
  return { kind: "publication", bytes };
}

/** A decoder stand-in: every record decodes, and the view is the docs' sample (Blue, preparation). */
function fakeDecoder(log: string[]): () => ViewDecoder {
  return () => ({
    open: (layout) => log.push(`open ${layout}`),
    decode: () => true,
    plainView: () => structuredClone(rawSampleViews[1]),
  });
}

function session(
  options: {
    registration?: "ok" | "refused";
    briefing?: unknown;
    commander?: Commander;
    stream?: (request: FakeRequest) => Response;
    timing?: { stallMs?: number; giveUpMs?: number; instructionPollMs?: number; decisionIntervalMs?: number };
    /** the person's instructions the recorder hands out (the test may push more) */
    instructions?: { id: number; text: string }[];
    /** the agent's general instructions (the test may change `text`) */
    general?: { text: string };
    /** another decoder than the sample's (#449) */
    decoder?: () => ViewDecoder;
    /** #945: armata.game's current decoder looked for (with the version the factory makes now) */
    live?: { refresh: () => Promise<unknown>; version: () => string };
  } = {},
) {
  let seatCalls = 0;
  const server = fakeServer({
    "POST /ais": () => options.registration === "refused"
      ? jsonReply({ refused: "key" }, 403)
      : jsonReply({ id: "public", name: "Example", credential: "ai-token" }),
    "GET /seat": (request) => {
      seatCalls += 1;
      const states = options.registration ? [{ seatings: [] }, { seatings: [{ room: "ABC123", seat: "s1", credential: "seat-token" }] }] : seatCalls === 1 ? [{ room: null }, { room: "ABC123" }] : [{ room: null }];
      return streamReply(
        [{ kind: "open", json: { resume: "keyframe" } }, ...states.map((json) => ({ kind: "state" as const, json }))],
        { hold: true, signal: request.signal },
      );
    },
    "GET /rooms/ABC123?as=fighter": () =>
      streamReply([
        { kind: "state", json: { you: "seat-2", phase: { kind: "lobby" } } },
        { kind: "state", json: { you: "seat-2", phase: { kind: "battle", ticket } } },
      ]),
    "POST /rooms/ABC123/act": () => jsonReply({ ok: true }),
    "GET /battles/b1/briefing": () => jsonReply(options.briefing ?? sampleBriefing),
    "GET /battles/b1/stream":
      options.stream ??
      (() =>
        streamReply([
          { kind: "open", json: { resume: "keyframe", tickHz: 10, layout: "LAYOUT" } },
          publication(114),
          publication(115),
          { kind: "chat", json: { text: "gl hf" } },
          publication(116),
          { kind: "status", json: { status: "finished" } },
        ])),
    "POST /battles/b1/up": (request) => {
      const body = request.body as { seq: number; items: { id: number }[] };
      return jsonReply({ seq: body.seq, results: body.items.map((item) => ({ id: item.id, ack: { error: null, refused: [] } })) });
    },
  });

  const controller = new AbortController();
  const statuses: string[] = [];
  const details: (string | null)[] = [];
  const decisions: DecisionRecord[] = [];
  const outcomes: BattleOutcome[] = [];
  const started: string[] = [];
  const decoderLog: string[] = [];
  const lives: LiveState[] = [];
  const recorder: AgentRecorder = {
    status: async (update) => {
      statuses.push(update.status);
      details.push(update.detail);
    },
    battleStarted: async ({ room, context }) => {
      started.push(`${room} ${context.me.id}`);
      return "battle-row";
    },
    decision: async (_battleId, record) => void decisions.push(record),
    live: async (battleId, state) => {
      expect(battleId).toBe("battle-row");
      lives.push(structuredClone(state));
    },
    battleEnded: async (_battleId, outcome) => {
      outcomes.push(outcome);
      controller.abort();
    },
    instructions: async (battleId, afterId) => {
      expect(battleId).toBe("battle-row");
      return (options.instructions ?? []).filter((item) => item.id > afterId);
    },
    ...(options.general ? { generalInstructions: async () => options.general!.text } : {}),
  };
  const done = runAgent({
    lobby: LOBBY,
    credential: CREDENTIAL,
    registration: options.registration ? { name: "Example", key: "test-key", online: () => {} } : undefined,
    commander: options.commander ?? new ScriptedCommander(),
    recorder,
    decoderFactory: options.decoder ?? fakeDecoder(decoderLog),
    ...(options.live ? { refreshDecoder: options.live.refresh, decoderVersion: options.live.version } : {}),
    decisionIntervalMs: 60_000,
    log: pino({ level: "silent" }),
    signal: controller.signal,
    fetcher: server.fetcher,
    retryDelayMs: 10,
    ...options.timing,
  });
  return { done, controller, server, statuses, details, decisions, outcomes, started, decoderLog, lives };
}

describe("runAgent", () => {
  it("uses the owner key for registration, the AI credential for seats and the seating credential throughout the game", async () => {
    const run = session({ registration: "ok" });
    await run.done;
    const [registration, stream, ...game] = run.server.requests;
    expect(registration).toMatchObject({ method: "POST", url: LOBBY + "/ais", player: null, body: { name: "Example", max_games: 1 } });
    expect(stream?.player).toBe("ai-token");
    expect(run.started).toEqual(["ABC123 blue-1"]);
    expect(game.every((request) => request.player === "seat-token")).toBe(true);
  });

  it("stops after an invalid owner key without exposing the secret", async () => {
    const run = session({ registration: "refused" });
    await run.done;
    expect(run.server.requests).toHaveLength(1);
    expect(run.details.at(-1)).toMatch(/rejected ARMATA_KEY/);
    expect(run.details.join(" ")).not.toContain("test-key");
  });

  it.each([1, 2, 3])("plays a whole api %i session: seat, ready, briefing, stream, orders, the end", async (api) => {
    const run = session({ briefing: { ...sampleBriefing, api } });
    await run.done;

    expect(run.statuses[0]).toBe("waiting");
    expect(run.statuses).toEqual(expect.arrayContaining(["seated", "playing"]));
    expect(run.statuses.at(-1)).toBe("offline");
    expect(run.started).toEqual(["ABC123 blue-1"]);
    expect(run.decoderLog).toEqual(["open LAYOUT"]);

    // one decision (the interval is a minute): the scripted buy, and the agent's ready in preparation
    expect(run.decisions).toHaveLength(1);
    const [decision] = run.decisions;
    expect(decision!).toMatchObject({ tick: 114, phase: "preparation", commander: "scripted", error: null });
    expect(decision!.orders.map((order) => order.kind)).toEqual(["confirm_purchase", "ready"]);
    expect(decision!.orders[0]).toMatchObject({ variant: "us_army_scouts_light_patrol", destination: [888, 900], carrier: null });
    expect(decision!.outcomes.every((outcome) => outcome.status === "admitted")).toBe(true);
    expect(decision!.snapshot).toMatchObject({ credits: 80, ownUnits: 9 });

    const up = run.server.requests.find((request) => request.url.endsWith("/battles/b1/up"))!;
    expect(up.player).toBe(CREDENTIAL);
    expect((up.body as { items: { id: number; queued: boolean }[] }).items.map((item) => [item.id, item.queued])).toEqual([
      [0, false],
      [1, false],
    ]);
    expect(run.outcomes).toEqual([{ status: "finished", result: null, scores: { us: 0, them: 0 } }]);
  });

  it("writes the battle as it stands for the live view, on its own clock: at its first look and at its end", async () => {
    const run = session();
    await run.done;
    // the first look (then not again within LIVE_EVERY_MS), and the end's
    expect(run.lives).toHaveLength(2);
    const [first, last] = run.lives.map((state) => LiveStateSchema.parse(state));
    expect(first!).toMatchObject({ tick: 114, phase: "preparation", money: { credits: 80 } });
    expect(first!.units).toHaveLength(9);
    // the end's counts the decision's orders and what the game made of them
    expect(last!.orders).toMatchObject({ sent: 2, admitted: 2, refused: 0 });
    expect(last!.decisions.count).toBe(1);
    expect(last!.bought.map((each) => [each.kind, each.count])).toEqual([["us_army_scouts_light_patrol", 1]]);
    // the decisions are written as before
    expect(run.decisions).toHaveLength(1);
  });

  it("records a commander's failure as a decision with an error (and sends nothing)", async () => {
    let calls = 0;
    const failing: Commander = {
      kind: "claude",
      model: "haiku",
      decide: async () => {
        calls += 1;
        throw new Error("claude exited with 1: not logged in");
      },
    };
    const run = session({ commander: failing });
    await run.done;
    expect(calls).toBe(1);
    expect(run.decisions[0]).toMatchObject({ error: "The commander failed: claude exited with 1: not logged in", orders: [], model: "haiku" });
    // #449: and says so on the agent's status line, not only in the feed
    expect(run.details).toContain("Playing blue in room ABC123 · the last decision failed: claude exited with 1: not logged in");
  });

  it("records the commander's explanation and exactly what it was sent (#454); nothing for a local commander", async () => {
    const payload = { model: "sonnet", system: "BRIEF", message: "Battle time 11.4 s" };
    const explaining: Commander = {
      kind: "claude",
      model: "sonnet",
      lastPayload: payload,
      decide: async () => ({ plan: "p", rationale: "r", explanation: "  Holding: nothing to buy yet.  ", orders: [], reply: "" }),
    };
    const run = session({ commander: explaining });
    await run.done;
    expect(run.decisions[0]).toMatchObject({ explanation: "Holding: nothing to buy yet.", payload });

    const scripted = session();
    await scripted.done;
    // the scripted commander briefs its rules (#468), but sends nothing anywhere to keep
    expect(scripted.decisions[0]).toMatchObject({ explanation: expect.stringContaining("Seen in the last"), payload: null });
  });

  it("says on the status line when the battle's view doesn't read, instead of playing silently (#449)", async () => {
    const run = session({
      decoder: () => ({ open: () => {}, decode: () => true, plainView: () => ({ tick: "soon", own: [] }) }),
    });
    await run.done;
    expect(run.decisions).toEqual([]);
    expect(run.details).toContain("Playing blue in room ABC123 · no decision: the battle's view doesn't read (tick: Invalid input: expected number, received string)");
  });

  it("says on the status line when the battle stream keeps failing to decode (#449)", async () => {
    const run = session({
      decoder: () => ({
        open: () => {},
        decode: () => {
          throw new Error("frame 114 doesn't follow 0");
        },
        plainView: () => null,
      }),
    });
    const timer = setInterval(() => {
      if (run.details.some((detail) => detail?.includes("doesn't decode"))) run.controller.abort();
    }, 5);
    await run.done;
    clearInterval(timer);
    expect(run.decisions).toEqual([]);
    expect(run.details).toContain("Playing blue in room ABC123 · no decision: the battle stream doesn't decode (frame 114 doesn't follow 0)");
  });

  it("takes armata.game's newer decoder mid-battle when the stream refuses the one in use (#945, HNYMM4)", async () => {
    // the decoder the worker started with refuses this build's layout; armata.game's current one reads it
    let version = "old";
    const refresh = vi.fn(async () => {
      version = "new";
    });
    const made: string[] = [];
    const freed: string[] = [];
    const run = session({
      live: { refresh, version: () => version },
      decoder: () => {
        const build = version;
        made.push(build);
        return {
          open: () => {
            if (build === "old") throw new Error("the publication layout is not this writer's");
          },
          decode: () => true,
          plainView: () => structuredClone(rawSampleViews[1]),
          free: () => void freed.push(build),
        };
      },
    });
    await run.done;
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(made).toEqual(["old", "new"]);
    expect(freed).toEqual(["old"]);
    expect(run.outcomes[0]?.status).toBe("finished");
    expect(run.decisions.length).toBeGreaterThan(0);
  });

  it("doesn't look for a newer decoder more than once a while when none is newer (#945)", async () => {
    const refresh = vi.fn(async () => {});
    const run = session({
      live: { refresh, version: () => "same" },
      decoder: () => ({
        open: () => {
          throw new Error("the publication layout is not this writer's");
        },
        decode: () => true,
        plainView: () => null,
      }),
    });
    // the stream reopens every 10 ms; give it a few dozen tries
    setTimeout(() => run.controller.abort(), 300);
    await run.done;
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("reports an unknown api and backs off before asking for its seat again", async () => {
    vi.useFakeTimers();
    // A future briefing can change shape along with its version.
    const run = session({ briefing: { api: 4 } });
    const seatRequests = () => run.server.requests.filter((request) => request.url === `${LOBBY}/seat`);
    try {
      await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
      expect(run.started).toEqual([]);
      expect(run.decoderLog).toEqual([]);
      expect(run.server.requests.some((request) => /\/battles\/b1\/(stream|up)$/.test(request.url))).toBe(false);
      expect(run.statuses.filter((status) => status === "error")).toHaveLength(1);
      expect(run.statuses.at(-1)).toBe("error");
      expect(run.details.at(-1)).toContain("Room ABC123: the battle speaks api 4; this agent knows 1, 2, 3");
      expect(seatRequests()).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(1);
      expect(seatRequests()).toHaveLength(2);
      expect(run.statuses.at(-1)).toBe("waiting");
    } finally {
      run.controller.abort();
      await run.done;
      vi.useRealTimers();
    }
  });

  it("reopens a stream gone silent, and leaves a battle whose server answers 404", async () => {
    let calls = 0;
    const run = session({
      timing: { stallMs: 100 },
      stream: (request) => {
        calls += 1;
        if (calls > 1) return jsonReply({ refused: "no such battle" }, 404);
        return streamReply([{ kind: "open", json: { resume: "keyframe", tickHz: 10, layout: "L" } }, publication(114)], {
          hold: true,
          signal: request.signal,
        });
      },
    });
    await run.done;
    expect(calls).toBe(2);
    const reopened = run.server.requests.filter((request) => request.url.includes("/stream"));
    expect(reopened[1]!.url).toMatch(/\/stream\?after=2$/);
    expect(run.outcomes).toEqual([{ status: "abandoned", result: null, scores: { us: 0, them: 0 } }]);
  });

  it("gives up on a battle unreachable for too long", async () => {
    const run = session({ timing: { stallMs: 50, giveUpMs: 150 }, stream: () => jsonReply({ refused: "busy" }, 503) });
    await run.done;
    expect(run.outcomes).toEqual([{ status: "abandoned", result: null, scores: null }]);
  });
});

/** A battle stream that publishes a tick every 10 ms until aborted. */
function tickingStream(request: FakeRequest): Response {
  let id = 0;
  let tick = 114;
  let timer: ReturnType<typeof setInterval> | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encodeRecord("open", ++id, new TextEncoder().encode(JSON.stringify({ resume: "keyframe", tickHz: 10, layout: "L" }))));
      timer = setInterval(() => {
        const bytes = new Uint8Array(28);
        new DataView(bytes.buffer).setUint32(0, tick++, true);
        controller.enqueue(encodeRecord("publication", ++id, bytes));
      }, 10);
      request.signal?.addEventListener("abort", () => {
        clearInterval(timer);
        controller.error(new DOMException("aborted", "AbortError"));
      });
    },
    cancel: () => clearInterval(timer),
  });
  return new Response(body);
}

const until = async (condition: () => boolean, ms = 2000) => {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

describe("runAgent with a person's instructions", () => {
  it("hands the commander the battle's instructions, decides at once on a new one, and records what it read and replied", async () => {
    const inputs: DecisionInput[] = [];
    const listening: Commander = {
      kind: "claude",
      model: "sonnet",
      decide: async (input) => {
        inputs.push(structuredClone(input));
        return { plan: "p", rationale: "r", orders: [], reply: `On it (${inputs.length}).` };
      },
    };
    const instructions = [{ id: 1, text: "Focus red-2" }];
    const run = session({ commander: listening, stream: tickingStream, instructions, timing: { instructionPollMs: 10 } });

    await until(() => run.decisions.length === 1);
    expect(inputs[0]!.instructions).toEqual([{ id: 1, text: "Focus red-2", fresh: true }]);
    expect(run.decisions[0]).toMatchObject({ instructions: ["Focus red-2"], seenInstructionIds: [1], reply: "On it (1)." });

    // the interval is a minute: only the new instruction can bring the next decision this soon
    instructions.push({ id: 2, text: "Hold the bridge instead" });
    await until(() => run.decisions.length === 2);
    expect(inputs[1]!.instructions).toEqual([
      { id: 1, text: "Focus red-2", fresh: false },
      { id: 2, text: "Hold the bridge instead", fresh: true },
    ]);
    expect(run.decisions[1]).toMatchObject({ seenInstructionIds: [2], reply: "On it (2)." });

    // nothing new: no third decision, and no reply when nothing was new
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(run.decisions).toHaveLength(2);
    run.controller.abort();
    await run.done;
  });

  it("gives the commander the agent's general instructions, and decides at once when they change (no restart)", async () => {
    const inputs: DecisionInput[] = [];
    const listening: Commander = {
      kind: "claude",
      model: "sonnet",
      decide: async (input) => {
        inputs.push(structuredClone(input));
        return { plan: "p", rationale: "r", orders: [], reply: "" };
      },
    };
    const general = { text: "Prefer helicopters to move troops quickly" };
    const run = session({ commander: listening, stream: tickingStream, general, timing: { instructionPollMs: 10 } });

    await until(() => run.decisions.length === 1);
    expect(inputs[0]).toMatchObject({ instructions: [], general: "Prefer helicopters to move troops quickly" });
    expect(run.decisions[0]).toMatchObject({ generalInstructions: "Prefer helicopters to move troops quickly", seenInstructionIds: [], reply: "" });

    // the interval is a minute: only the change can bring the next decision this soon
    general.text = "  Keep the tanks back  ";
    await until(() => run.decisions.length === 2);
    expect(inputs[1]!.general).toBe("Keep the tanks back");
    expect(run.decisions[1]!.generalInstructions).toBe("Keep the tanks back");

    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(run.decisions).toHaveLength(2);
    run.controller.abort();
    await run.done;
  });

  it("doesn't mark an instruction read when the commander failed, nor retry it on every tick", async () => {
    let calls = 0;
    const failing: Commander = {
      kind: "claude",
      model: "sonnet",
      decide: async () => {
        calls += 1;
        throw new Error("rate limited");
      },
    };
    const run = session({ commander: failing, stream: tickingStream, instructions: [{ id: 7, text: "Push" }], timing: { instructionPollMs: 10 } });
    await until(() => run.decisions.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls).toBe(1);
    expect(run.decisions[0]).toMatchObject({ instructions: ["Push"], seenInstructionIds: [], reply: "" });
    run.controller.abort();
    await run.done;
  });
});

describe("runAgent with a commander that plays the seat itself (#767)", () => {
  it("asks it every second of battle with the view, tells it what the game made of its orders, and writes the seconds between as one decision", async () => {
    const inputs: DecisionInput[] = [];
    const settled: number[] = [];
    let second = 0;
    const seat: Commander = {
      kind: "lite",
      model: "T.12",
      pace: "second",
      decide: async (input) => {
        inputs.push(input);
        second += 1;
        return { plan: `plan ${second}`, rationale: `0:0${second} zone: word ${second}`, explanation: `0:0${second} zone: word ${second} because why`, orders: [{ kind: "stop", units: [1] }], reply: "" };
      },
      settle: (orders, result) => void settled.push(orders.length, result?.acks.length ?? -1),
    };
    const run = session({ commander: seat, stream: tickingStream, timing: { decisionIntervalMs: 250 } });
    await until(() => run.decisions.length === 2);
    run.controller.abort();
    await run.done;

    // every second (10 ticks of 10 ms): the view handed over, parsed and raw
    expect(inputs.length).toBeGreaterThanOrEqual(3);
    expect(inputs[0]!.view?.plain.tick).toBeDefined();
    expect(inputs[0]!.view?.raw).toBeDefined();
    expect(settled.slice(0, 2)).toEqual([1, 1]);
    // it readies itself: the runner adds no ready
    expect(run.decisions.flatMap((decision) => decision.orders).some((order) => order.kind === "ready")).toBe(false);
    // the first second written at once; then the seconds since, as one decision: their orders and words
    expect(run.decisions[0]!.orders).toHaveLength(1);
    const merged = run.decisions[1]!;
    expect(merged.orders.length).toBeGreaterThanOrEqual(2);
    expect(merged.outcomes).toHaveLength(merged.orders.length);
    expect(merged.rationale.split("\n")).toHaveLength(merged.orders.length);
    expect(merged.rationale).toMatch(/^0:02 zone: word 2\n/);
    expect(merged.explanation).toMatch(/because why$/);
    // the plan: the last second's
    expect(merged.plan).toBe(`plan ${1 + merged.orders.length}`);
    // the battle over (here: the agent stopped), the seconds since the last written are written too: every order once
    expect(run.decisions.flatMap((decision) => decision.orders)).toHaveLength(inputs.length);
  });

  it("writes a failure that persists once, not every second", async () => {
    let calls = 0;
    const failing: Commander = {
      kind: "lite",
      model: "T.12",
      pace: "second",
      decide: async () => {
        calls += 1;
        throw new Error("the seat broke");
      },
    };
    const run = session({ commander: failing, stream: tickingStream });
    await until(() => calls >= 5);
    run.controller.abort();
    await run.done;
    // the first failure written at once; the interval is a minute: then only what's left at the end
    expect(run.decisions.length).toBeLessThanOrEqual(2);
    expect(run.decisions[0]!.error).toMatch(/the seat broke/);
  });
});
