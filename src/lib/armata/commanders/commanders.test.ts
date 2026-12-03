import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { spawn } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { buildSituation } from "@/lib/armata/situation";
import { decisionJsonSchema, decisionMessage, systemPrompt } from "@/lib/armata/commanders/prompt";
import { ClaudeCliCommander, ClaudeCliError, claudeArgs, parseClaudeOutput } from "@/lib/armata/commanders/claude-cli";
import { scriptedDecision, ScriptedCommander, targetObjective } from "@/lib/armata/commanders/scripted";
import { emptyMemory } from "@/lib/armata/commanders/types";
import { sampleContext, sampleView } from "@/lib/armata/fixtures";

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

  it("gives the CLI a JSON Schema it accepts (no tuples' prefixItems)", () => {
    const schema = decisionJsonSchema();
    expect(schema).not.toContain("prefixItems");
    expect(schema).not.toContain("$schema");
    expect(JSON.parse(schema)).toMatchObject({ type: "object", required: ["plan", "rationale", "orders"] });
  });
});

const decision = { plan: "p", rationale: "r", orders: [{ kind: "attack_move", units: [1], goal: [2, 3] }] };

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
    await expect(commander.decide({ context, situation, memory: emptyMemory() })).resolves.toEqual(decision);
    expect(calls[0]!.bin).toBe("claude");
    expect(calls[0]!.stdin).toContain("SITUATION (JSON)");
    expect(commander.model).toBe("claude-haiku-5-5");
  });

  it("reports a failing CLI with its output", async () => {
    const { spawn } = fakeSpawn("Error: not logged in", 1);
    const commander = new ClaudeCliCommander({ bin: "claude", model: null, decisionIntervalS: 15, spawn });
    await expect(commander.decide({ context, situation, memory: emptyMemory() })).rejects.toThrow(/exited with 1: Error: not logged in/);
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
    expect((await commander.decide({ context, situation: buildSituation(context, view), memory: emptyMemory() })).orders).toEqual([]);
  });

  it("aims at the nearest objective not ours", () => {
    const held = { ...situation, objectives: situation.objectives.map((objective, index) => (index === 0 ? { ...objective, owner: "us" as const } : objective)) };
    expect(targetObjective(held)).toEqual([794, 294]);
  });
});
