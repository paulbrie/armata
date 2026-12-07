import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { spawn } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { buildSituation } from "@/lib/armata/situation";
import { decisionJsonSchema, decisionMessage, systemPrompt } from "@/lib/armata/commanders/prompt";
import { DOCTRINE, savedDoctrine } from "@/lib/armata/commanders/doctrine";
import { ClaudeCliCommander, ClaudeCliError, claudeArgs, failureText, parseClaudeOutput } from "@/lib/armata/commanders/claude-cli";
import { SCRIPTED_REPLY, scriptedDecision, ScriptedCommander, targetObjective } from "@/lib/armata/commanders/scripted";
import { emptyMemory } from "@/lib/armata/commanders/types";
import { sampleContext, sampleView } from "@/lib/armata/fixtures";
import { DECISION_TEXT_MAX } from "@/schemas/armata/orders";

const context = sampleContext();
const situation = buildSituation(context, sampleView(1));

describe("prompt", () => {
  it("briefs the battle once: side, map, objectives, the shop, the orders", () => {
    const text = systemPrompt(context, { decisionIntervalS: 20 });
    expect(text).toContain("every 20 s");
    expect(text).toContain("player blue-1, side blue, faction us");
    expect(text).toContain("- crossroads (junction) at [888, 900], radius 50 m, 601 m from your entry");
    expect(text).toContain("- rifle_squad: Rifle Squad — infantry, 90 cr, infantry");
    expect(text).toContain("carries 8 soldiers");
    expect(text).not.toContain("us_future_unit");
    expect(text).toContain("At most 8 orders a second");
  });

  it("hands back the plan and how the last orders fared", () => {
    const memory = { plan: "Take the crossroads.", recent: [{ timeS: 5, orders: ["Ready: end preparation"], problems: ["Buy X: insufficient_credits"] }] };
    const text = decisionMessage(situation, memory);
    expect(text).toContain("Battle time 11.4 s (tick 114). Phase: preparation, preparation ends in 3596 s");
    expect(text).toContain("YOUR PLAN SO FAR: Take the crossroads.");
    expect(text).toContain("- at 5 s: Ready: end preparation. Problems: Buy X: insufficient_credits");
    const json = JSON.parse(text.slice(text.indexOf("{")));
    expect(json.own).toHaveLength(9);
    expect(json.tick).toBeUndefined();
    expect(decisionMessage(situation, emptyMemory())).toContain("YOUR PLAN SO FAR: none yet");
  });

  it("lists every seat with its side and entry, and tells how to take a person's instructions", () => {
    const text = systemPrompt(context, { decisionIntervalS: 20 });
    expect(text).toContain("PLAYERS:\n- blue-1: you, side blue, faction us, human, its units enter at [1000, 1490]");
    expect(text).toContain("- red-1: enemy, side red, faction eastern, active ai, its units enter at [1000, 10]");
    expect(text).toContain("YOUR HUMAN COMMANDER");
    expect(text).toContain("- reply:");
  });

  it("puts the battle's instructions before the plan, the new ones marked", () => {
    const text = decisionMessage(situation, emptyMemory(), [
      { id: 1, text: "Focus  red-2\non the left", fresh: false },
      { id: 2, text: "Hold the bridge", fresh: true },
    ]);
    expect(text).toContain("INSTRUCTIONS FROM YOUR HUMAN COMMANDER (oldest first; NEW ones need a reply):\n- Focus red-2 on the left\n- NEW: Hold the bridge\nYOUR PLAN SO FAR");
    expect(decisionMessage(situation, emptyMemory(), [])).not.toContain("INSTRUCTIONS");
  });

  it("puts the agent's general instructions first, before the battle's", () => {
    const text = decisionMessage(situation, emptyMemory(), [{ id: 2, text: "Hold the bridge", fresh: true }], "  Prefer helicopters to move troops  ");
    expect(text).toContain(
      "GENERAL INSTRUCTIONS (standing orders for every battle):\nPrefer helicopters to move troops\nINSTRUCTIONS FROM YOUR HUMAN COMMANDER",
    );
    expect(decisionMessage(situation, emptyMemory(), [], "  ")).not.toContain("GENERAL");
    expect(systemPrompt(context, { decisionIntervalS: 20 })).toContain("GENERAL INSTRUCTIONS, when given");
  });

  it("fights by the default doctrine, which the person's instructions override (#427)", () => {
    const text = systemPrompt(context, { decisionIntervalS: 20 });
    expect(text).toContain("Both override the DOCTRINE below where they conflict.");
    expect(text).toContain("DOCTRINE (how to fight unless your human commander says otherwise):\nHow the game is won");
    expect(text).toContain("Opening: buy eyes (a scout team) and supply first.");
    expect(text).toContain('"direction":"reverse"');
    // our answer's format, not the doctrine's source's
    expect(text).not.toContain("memo");
  });

  it("fights by the agent's own doctrine when it has one (#442), the rest of the prompt unchanged", () => {
    const text = systemPrompt(context, { decisionIntervalS: 20, doctrine: "Rush the nearest flag with everything." });
    expect(text).toContain("DOCTRINE (how to fight unless your human commander says otherwise):\nRush the nearest flag with everything.");
    expect(text).not.toContain("Opening: buy eyes");
    expect(text).toContain('{"kind":"confirm_purchase"');
    expect(systemPrompt(context, { decisionIntervalS: 20, doctrine: "  " })).toContain("Opening: buy eyes");
  });

  it("saves a doctrine as plain text, and the built-in one (or nothing) as null (#442)", () => {
    expect(savedDoctrine("  Hold the bridge.\r\nNever retreat.\r\n")).toBe("Hold the bridge.\nNever retreat.");
    expect(savedDoctrine("")).toBeNull();
    expect(savedDoctrine(null)).toBeNull();
    expect(savedDoctrine(`\n${DOCTRINE.replace(/\n/g, "\r\n")}\n`)).toBeNull();
  });

  it("gives the CLI a JSON Schema it accepts (no tuples' prefixItems)", () => {
    const schema = decisionJsonSchema();
    expect(schema).not.toContain("prefixItems");
    expect(schema).not.toContain("$schema");
    expect(JSON.parse(schema)).toMatchObject({ type: "object", required: ["plan", "rationale", "orders", "explanation"] });
  });
});

const decision = { plan: "p", rationale: "r", orders: [{ kind: "attack_move", units: [1], goal: [2, 3] }], reply: "On it." };

describe("parseClaudeOutput", () => {
  it("reads the structured output, the cost and the model", () => {
    const stdout = JSON.stringify({
      type: "result",
      is_error: false,
      structured_output: decision,
      total_cost_usd: 0.01,
      modelUsage: { "claude-sonnet-5-5": {} },
    });
    expect(parseClaudeOutput(stdout)).toEqual({ decision, costUsd: 0.01, model: "claude-sonnet-5-5" });
  });

  it("cuts a text too long to fit instead of failing the decision: its orders still go (#460)", () => {
    const long = { ...decision, plan: "p".repeat(5000), rationale: "r".repeat(1300), explanation: "e".repeat(9000), reply: "y".repeat(800) };
    const read = parseClaudeOutput(JSON.stringify({ type: "result", structured_output: long })).decision;
    expect(read.orders).toEqual(decision.orders);
    expect([read.plan.length, read.rationale.length, read.explanation!.length, read.reply.length]).toEqual([
      DECISION_TEXT_MAX.plan,
      DECISION_TEXT_MAX.rationale,
      DECISION_TEXT_MAX.explanation,
      DECISION_TEXT_MAX.reply,
    ]);
    expect(read.explanation!.endsWith("…")).toBe(true);
    // what fits is left alone; a bad order still fails the decision
    expect(parseClaudeOutput(JSON.stringify({ type: "result", structured_output: { ...decision, explanation: "Short." } })).decision.explanation).toBe("Short.");
    expect(() => parseClaudeOutput(JSON.stringify({ type: "result", structured_output: { ...long, orders: [{ kind: "teleport" }] } }))).toThrow(/invalid: orders/);
  });

  it("still tells Claude each text's limit", () => {
    const { properties } = JSON.parse(decisionJsonSchema()) as { properties: Record<string, { maxLength?: number }> };
    expect(properties.explanation!.maxLength).toBe(DECISION_TEXT_MAX.explanation);
    expect(properties.plan!.maxLength).toBe(DECISION_TEXT_MAX.plan);
  });

  it("reads a decision without a reply as an empty reply", () => {
    const silent = { plan: decision.plan, rationale: decision.rationale, orders: decision.orders };
    expect(parseClaudeOutput(JSON.stringify({ type: "result", structured_output: silent })).decision.reply).toBe("");
  });

  it("falls back to a JSON `result`", () => {
    expect(parseClaudeOutput(JSON.stringify({ type: "result", result: JSON.stringify(decision) })).decision).toEqual(decision);
  });

  it("explains what went wrong", () => {
    expect(() => parseClaudeOutput("oops")).toThrow(/no JSON result/);
    expect(() => parseClaudeOutput(JSON.stringify({ type: "result", is_error: true, result: "rate limited" }))).toThrow(/rate limited/);
    expect(() =>
      parseClaudeOutput(JSON.stringify({ type: "result", structured_output: { ...decision, orders: [{ kind: "nuke" }] } })),
    ).toThrow(ClaudeCliError);
  });
});

describe("claudeArgs", () => {
  it("runs print mode with no tools, no MCP, no settings, no session, and the schema", () => {
    const args = claudeArgs({ model: "haiku", system: "SYS", schema: "{}" });
    expect(args).toEqual(expect.arrayContaining(["-p", "--no-session-persistence", "--strict-mcp-config"]));
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("");
    expect(args[args.indexOf("--system-prompt") + 1]).toBe("SYS");
    expect(args[args.indexOf("--model") + 1]).toBe("haiku");
    expect(claudeArgs({ model: null, system: "", schema: "{}" })).not.toContain("--model");
  });
});

/** A child process stand-in: records stdin, answers with `stdout` and `code`. */
function fakeSpawn(stdout: string, code = 0) {
  const calls: { bin: string; args: string[]; stdin: string }[] = [];
  const spawnFn = vi.fn((bin: string, args: string[]) => {
    const child = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      kill: vi.fn(),
    });
    const call = { bin, args, stdin: "" };
    calls.push(call);
    child.stdin.on("data", (chunk: Buffer) => (call.stdin += chunk.toString()));
    child.stdin.on("finish", () => {
      child.stdout.end(stdout);
      child.stderr.end();
      setTimeout(() => child.emit("close", code), 0);
    });
    return child;
  });
  return { spawn: spawnFn as unknown as typeof spawn, calls };
}

describe("ClaudeCliCommander", () => {
  it("sends the situation on stdin and returns the decision", async () => {
    const { spawn, calls } = fakeSpawn(JSON.stringify({ type: "result", structured_output: decision, modelUsage: { "claude-haiku-5-5": {} } }));
    const commander = new ClaudeCliCommander({ bin: "claude", model: "haiku", decisionIntervalS: 15, spawn });
    await expect(commander.decide({ context, situation, memory: emptyMemory(), instructions: [] })).resolves.toEqual(decision);
    expect(calls[0]!.bin).toBe("claude");
    expect(calls[0]!.stdin).toContain("SITUATION (JSON)");
    expect(commander.model).toBe("claude-haiku-5-5");
  });

  it("reads the agent's doctrine before each decision: a saved change applies from the next one (#442)", async () => {
    const { spawn, calls } = fakeSpawn(JSON.stringify({ type: "result", structured_output: decision }));
    const saved: (string | null)[] = [null, "Hold the bridge.", "Hold the bridge."];
    const doctrine = vi.fn(async () => {
      const next = saved.shift();
      if (next === undefined) throw new Error("database down");
      return next;
    });
    const commander = new ClaudeCliCommander({ bin: "claude", model: null, decisionIntervalS: 15, spawn, doctrine });
    const system = (index: number) => calls[index]!.args[calls[index]!.args.indexOf("--system-prompt") + 1]!;
    for (let i = 0; i < 4; i++) await commander.decide({ context, situation, memory: emptyMemory(), instructions: [] });
    expect(system(0)).toContain("Opening: buy eyes");
    expect(system(1)).toContain("DOCTRINE (how to fight unless your human commander says otherwise):\nHold the bridge.");
    expect(system(2)).toBe(system(1));
    // unreadable: keeps the one in use
    expect(system(3)).toBe(system(1));
    expect(doctrine).toHaveBeenCalledTimes(4);
  });

  it("asks for a briefing about the battle, never for its own thinking: Claude's safeguards refuse that (#462)", () => {
    const asked = `${systemPrompt(context, { decisionIntervalS: 15 })}\n${decisionJsonSchema()}`.toLowerCase();
    for (const phrase of ["why you chose", "options you weighed", "your reasoning", "your thinking", "your thought", "chain of thought", "think step by step"]) {
      expect(asked, phrase).not.toContain(phrase);
    }
  });

  it("reports a refused call with the API's own message, from its start (#462)", async () => {
    const message =
      "API Error: Sonnet 5.5's safeguards flagged this message (https://www.anthropic.com/legal/aup).\n\nIt looked like a request for Claude's internal reasoning.\n\nDetails: `[reasoning_extraction]`\n\nRequest ID: req_1";
    const { spawn } = fakeSpawn(JSON.stringify({ type: "result", subtype: "success", is_error: true, result: message }), 1);
    const commander = new ClaudeCliCommander({ bin: "claude", model: "sonnet", decisionIntervalS: 15, spawn });
    await expect(commander.decide({ context, situation, memory: emptyMemory(), instructions: [] })).rejects.toThrow(
      "claude exited with 1: API Error: Sonnet 5.5's safeguards flagged this message (https://www.anthropic.com/legal/aup). It looked like a request for Claude's internal reasoning. Details: `[reasoning_extraction]` Request ID: req_1",
    );
    expect(failureText("", "boom")).toBe("boom");
    expect(failureText("x".repeat(400), "")).toHaveLength(300);
  });

  it("reports a failing CLI with its output", async () => {
    const { spawn } = fakeSpawn("Error: not logged in", 1);
    const commander = new ClaudeCliCommander({ bin: "claude", model: null, decisionIntervalS: 15, spawn });
    await expect(commander.decide({ context, situation, memory: emptyMemory(), instructions: [] })).rejects.toThrow(/exited with 1: Error: not logged in/);
  });

  it("keeps exactly what it sent, for the decision's record: the system prompt and the message, a failed call's too (#454)", async () => {
    const answer = { ...decision, explanation: "Scouts first: nothing is seen yet." };
    const ok = fakeSpawn(JSON.stringify({ type: "result", structured_output: answer }));
    const commander = new ClaudeCliCommander({ bin: "claude", model: "sonnet", decisionIntervalS: 15, spawn: ok.spawn });
    expect(commander.lastPayload).toBeNull();
    await expect(commander.decide({ context, situation, memory: emptyMemory(), instructions: [] })).resolves.toMatchObject({ explanation: "Scouts first: nothing is seen yet." });
    const args = ok.calls[0]!.args;
    expect(commander.lastPayload).toEqual({ model: "sonnet", system: args[args.indexOf("--system-prompt") + 1], message: ok.calls[0]!.stdin });
    expect(commander.lastPayload!.system).toContain("explanation: an order-by-order briefing for the people watching");

    const failing = new ClaudeCliCommander({ bin: "claude", model: null, decisionIntervalS: 15, spawn: fakeSpawn("Error: not logged in", 1).spawn });
    await expect(failing.decide({ context, situation, memory: emptyMemory(), instructions: [] })).rejects.toThrow();
    expect(failing.lastPayload).toMatchObject({ model: null, message: expect.stringContaining("SITUATION (JSON)") });
  });
});

describe("scripted commander", () => {
  it("buys a mix it can afford, toward the nearest objective it doesn't hold, within the cap", () => {
    const view = sampleView(1);
    view.skirmish!.players[0]!.credits = 1000;
    view.skirmish!.players[0]!.offered = null;
    const rich = buildSituation(context, view);
    const result = scriptedDecision(context, rich, 0);
    const buys = result.orders.filter((order) => order.kind === "confirm_purchase");
    expect(buys.length).toBe(4);
    const spent = buys.reduce((sum, order) => sum + (order.kind === "confirm_purchase" ? context.units[order.variant]!.cost! : 0), 0);
    expect(spent).toBeLessThanOrEqual(1000);
    expect(buys[0]).toMatchObject({ variant: "rifle_squad", destination: [888, 900] });
    // preparation: units stay where they are
    expect(result.orders.some((order) => order.kind === "attack_move")).toBe(false);
  });

  it("buys only from a narrowed shop when there is one", () => {
    const view = sampleView(1);
    view.skirmish!.players[0]!.credits = 500;
    const result = scriptedDecision(context, buildSituation(context, view), 0);
    const variants = result.orders.flatMap((order) => (order.kind === "confirm_purchase" ? [order.variant] : []));
    expect(new Set(variants)).toEqual(new Set(["rifle_squad", "us_army_scouts_light_patrol"]));
  });

  it("sends idle units to the objective once the battle is on", () => {
    const view = sampleView(1);
    view.skirmish!.phase = "active";
    view.skirmish!.players[0]!.credits = 0;
    const active = buildSituation(context, view);
    const move = scriptedDecision(context, active, 0).orders.find((order) => order.kind === "attack_move");
    // idle, orderless, not in a building: 1, 2, 4, 5, 7, 8 (6 is flying, 3 moving, 0 garrisoning)
    expect(move).toEqual({ kind: "attack_move", units: [1, 2, 4, 5, 7, 8], goal: [888, 900] });
  });

  it("does nothing once the battle is decided", async () => {
    const view = sampleView(1);
    view.skirmish!.result = "blue";
    const commander = new ScriptedCommander();
    expect((await commander.decide({ context, situation: buildSituation(context, view), memory: emptyMemory(), instructions: [] })).orders).toEqual([]);
  });

  it("answers a new instruction that it can't read them, and stays quiet otherwise", async () => {
    const commander = new ScriptedCommander();
    const ask = (fresh: boolean) =>
      commander.decide({ context, situation, memory: emptyMemory(), instructions: [{ id: 1, text: "Focus red-2", fresh }] });
    expect((await ask(true)).reply).toBe(SCRIPTED_REPLY);
    expect((await ask(false)).reply).toBe("");
  });

  it("aims at the nearest objective not ours", () => {
    const held = { ...situation, objectives: situation.objectives.map((objective, index) => (index === 0 ? { ...objective, owner: "us" as const } : objective)) };
    expect(targetObjective(held)).toEqual([794, 294]);
  });
});
