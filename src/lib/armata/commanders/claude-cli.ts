import { spawn as nodeSpawn } from "node:child_process";
import { childEnvironment } from "@/lib/env";
import { tmpdir } from "node:os";
import { z } from "zod";
import { clampDecisionText, CommanderDecisionSchema, type CommanderDecision } from "@/schemas/armata/orders";
import type { WatcherNote } from "../annotations";
import { UnitNotes } from "./unit-notes";
import type { Commander, CommanderPayload, DecisionInput } from "@/lib/armata/commanders/types";
import { decisionJsonSchema, decisionMessage, systemPrompt } from "@/lib/armata/commanders/prompt";

/**
 * Claude as the commander, through Claude Code's CLI in print mode: one `claude -p` per decision, with the
 * battle brief as its system prompt, no tools, no MCP servers, no session kept, and the decision's JSON
 * Schema as its structured output. Each call stands alone: the plan and the last orders' fate come back in
 * the message (CommanderMemory), which keeps calls fast and every decision a self-contained example.
 */

export interface ClaudeCliOptions {
  bin: string;
  /** an alias (sonnet, haiku, opus) or a model id; null for the CLI's default */
  model: string | null;
  decisionIntervalS: number;
  /**
   * #442: the agent's own doctrine as it is now (null: the built-in one), read before each decision so a saved
   * change applies from the next one, battle under way or not. Absent: always the built-in one.
   */
  doctrine?: () => Promise<string | null>;
  timeoutMs?: number;
  spawn?: typeof nodeSpawn;
}

/** The print-mode result line (`--output-format json`): only what we read. */
export const CliResultSchema = z.looseObject({
  type: z.literal("result"),
  subtype: z.string().optional(),
  is_error: z.boolean().optional(),
  result: z.string().optional(),
  structured_output: z.unknown().optional(),
  total_cost_usd: z.number().optional(),
  modelUsage: z.record(z.string(), z.unknown()).optional(),
});

export class ClaudeCliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClaudeCliError";
  }
}

export function claudeArgs(options: { model: string | null; system: string; schema: string }): string[] {
  const args = [
    "-p",
    "--output-format",
    "json",
    "--json-schema",
    options.schema,
    "--system-prompt",
    options.system,
    // a commander needs no tools, MCP servers, settings, or a session to resume
    "--tools",
    "",
    "--strict-mcp-config",
    "--setting-sources",
    "",
    "--no-session-persistence",
  ];
  if (options.model) args.push("--model", options.model);
  return args;
}

/** Reads the CLI's JSON result: the structured output, validated as a decision. */
export function parseClaudeOutput(stdout: string): { decision: CommanderDecision; costUsd: number | null; model: string | null } {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout.trim());
  } catch {
    throw new ClaudeCliError(`claude printed no JSON result: ${stdout.trim().slice(0, 200) || "(nothing)"}`);
  }
  const result = CliResultSchema.safeParse(raw);
  if (!result.success) throw new ClaudeCliError("claude's result has an unexpected shape");
  if (result.data.is_error) throw new ClaudeCliError(`claude failed: ${result.data.result ?? result.data.subtype ?? "error"}`);
  let output = result.data.structured_output;
  if (output === undefined && result.data.result) {
    try {
      output = JSON.parse(result.data.result);
    } catch {
      throw new ClaudeCliError("claude answered without a structured decision");
    }
  }
  // a text over its length is cut, not a failed decision: its orders still go (#460)
  const decision = CommanderDecisionSchema.safeParse(clampDecisionText(output));
  if (!decision.success) {
    const issue = decision.error.issues[0];
    throw new ClaudeCliError(`claude's decision is invalid: ${issue ? `${issue.path.join(".")}: ${issue.message}` : "?"}`);
  }
  const models = Object.keys(result.data.modelUsage ?? {});
  return { decision: decision.data, costUsd: result.data.total_cost_usd ?? null, model: models[0] ?? null };
}

/**
 * What a failed run says (#462): the CLI prints its JSON result even when it fails, and the API's message is that
 * result's `result`, from its start (the error's name, its details, the request id). Else stderr, else stdout.
 */
export function failureText(stdout: string, stderr: string): string {
  try {
    const parsed = JSON.parse(stdout.trim()) as { result?: unknown; subtype?: unknown };
    const text = typeof parsed.result === "string" && parsed.result.trim() ? parsed.result : typeof parsed.subtype === "string" ? parsed.subtype : null;
    if (text) return text.trim().replace(/\s*\n\s*/g, " ").slice(0, 600);
  } catch {
    // not the CLI's JSON: show the raw output
  }
  return (stderr || stdout).trim().slice(-300);
}

export class ClaudeCliCommander implements Commander {
  readonly kind = "claude" as const;
  private readonly schema = decisionJsonSchema();
  private system: { context: DecisionInput["context"]; doctrine: string | null; text: string } | null = null;
  /** the model the CLI reported for the last decision (resolves aliases) */
  lastModel: string | null = null;
  lastCostUsd: number | null = null;
  /** #454: what the last decision sent (the system prompt and the message on stdin) */
  lastPayload: CommanderPayload | null = null;
  /** #945: what its units are doing, for watchers (its labels, else their latest orders) */
  private unitNotes = new UnitNotes();
  private lastSeen: { context: DecisionInput["context"]; situation: DecisionInput["situation"]; home: readonly number[] } | null = null;

  constructor(private readonly options: ClaudeCliOptions) {}

  get model(): string | null {
    return this.lastModel ?? this.options.model;
  }

  async decide(input: DecisionInput, signal?: AbortSignal): Promise<CommanderDecision> {
    this.lastPayload = null;
    // a doctrine that can't be read keeps the one in use (the built-in one at first)
    const doctrine = this.options.doctrine ? await this.options.doctrine().catch(() => this.system?.doctrine ?? null) : null;
    if (this.system?.context !== input.context || this.system.doctrine !== doctrine) {
      const text = systemPrompt(input.context, { decisionIntervalS: this.options.decisionIntervalS, doctrine });
      this.system = { context: input.context, doctrine, text };
    }
    const args = claudeArgs({ model: this.options.model, system: this.system.text, schema: this.schema });
    const message = decisionMessage(input.situation, input.memory, input.instructions, input.general);
    this.lastPayload = { model: this.options.model, system: this.system.text, message };
    const stdout = await this.run(args, message, signal);
    const { decision, costUsd, model } = parseClaudeOutput(stdout);
    this.lastModel = model ?? this.options.model;
    this.lastCostUsd = costUsd;
    // a new battle (one commander plays an agent's every battle): its units' notes start afresh (ids are reused)
    if (this.lastSeen && this.lastSeen.context !== input.context) this.unitNotes = new UnitNotes();
    this.unitNotes.take(decision, input.situation);
    this.lastSeen = { context: input.context, situation: input.situation, home: input.context.home };
    return decision;
  }

  /** #945: the watchers' notes: its plan at our entry, over its units what each is doing (its labels, else its orders). */
  annotations(): WatcherNote[] {
    return this.lastSeen ? this.unitNotes.notes(this.lastSeen.situation, this.lastSeen.home) : [];
  }

  private run(args: string[], stdin: string, signal?: AbortSignal): Promise<string> {
    return runClaudeCli({ bin: this.options.bin, args, stdin, signal, timeoutMs: this.options.timeoutMs, spawn: this.options.spawn });
  }
}

/**
 * One `claude -p` run: the message on stdin, its stdout once it exits 0 (else a ClaudeCliError with what it said),
 * killed past `timeoutMs` or on `signal`. Also #908's lookup of who asks to join (`src/lib/people/lookup.ts`).
 */
export function runClaudeCli(options: {
  bin: string;
  args: string[];
  stdin: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  spawn?: typeof nodeSpawn;
}): Promise<string> {
  const { bin, args, stdin, signal } = options;
  const spawn = options.spawn ?? nodeSpawn;
  const timeoutMs = options.timeoutMs ?? 120_000;
  return new Promise((resolve, reject) => {
    // a neutral working directory: no project CLAUDE.md or settings leak into the run
    const child = spawn(bin, args, { cwd: tmpdir(), env: childEnvironment(), stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (error: Error | null, value?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (error) reject(error);
      else resolve(value ?? "");
    };
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      finish(new ClaudeCliError(`claude took longer than ${Math.round(timeoutMs / 1000)} s`));
    }, timeoutMs);
    const onAbort = () => {
      child.kill("SIGTERM");
      finish(new ClaudeCliError("aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout?.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr?.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", (error) => finish(new ClaudeCliError(`could not run ${bin}: ${error.message}`)));
    child.on("close", (code) => {
      if (code === 0) finish(null, stdout);
      else finish(new ClaudeCliError(`claude exited with ${code}: ${failureText(stdout, stderr)}`));
    });
    child.stdin?.on("error", () => {});
    child.stdin?.end(stdin);
  });
}
