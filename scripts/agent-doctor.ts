/**
 * Checks, where it runs, everything the agent worker needs to play (#449): for "the AI is in its seat but sends no
 * orders" in production. Run it in the server's web terminal (/admin/terminal) and read it top to bottom:
 *
 *   npm run agent:doctor                  every check, one real Claude decision on the fixture included
 *   npm run agent:doctor -- --no-claude   without asking Claude (no cost; the CLI's login is not checked)
 *
 * 1. the worker process is running, 2. Armata's decoder loads, 3. the Claude Code CLI is found and answers one
 * decision (its login), 4. the lobby answers, 5. each agent: status, latest battle, its decisions and errors.
 * Read only: it changes nothing, and opens no seat (the worker's would be taken).
 */
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { childEnvironment, env } from "@/lib/env";
import { BriefingSchema } from "@/schemas/armata/briefing";
import { PlainViewSchema } from "@/schemas/armata/view";
import { loadDecoderFactory } from "@/lib/armata/decoder";
import { buildBattleContext, buildSituation } from "@/lib/armata/situation";
import { ClaudeCliCommander } from "@/lib/armata/commanders/claude-cli";
import { emptyMemory } from "@/lib/armata/commanders/types";
import { sampleBriefing } from "@/lib/armata/fixtures/briefing";
import { agentsHealth } from "@/services/server/battlesService";

const { values } = parseArgs({ options: { "no-claude": { type: "boolean", default: false } } });
let problems = 0;
const ok = (label: string, detail = "") => console.log(`✓ ${label}${detail ? `: ${detail}` : ""}`);
const bad = (label: string, detail: string, hint?: string) => {
  problems += 1;
  console.log(`✗ ${label}: ${detail}${hint ? `\n    → ${hint}` : ""}`);
};
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
function ago(date: Date | null): string {
  if (!date) return "never";
  const s = Math.round((Date.now() - date.getTime()) / 1000);
  if (s < 120) return `${s} s ago`;
  if (s < 7200) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}

/** Other processes running the agent worker (Linux: /proc). */
function workerProcesses(): number[] {
  if (!existsSync("/proc")) return [];
  const found: number[] = [];
  for (const entry of readdirSync("/proc")) {
    if (!/^\d+$/.test(entry) || Number(entry) === process.pid) continue;
    try {
      const cmdline = readFileSync(`/proc/${entry}/cmdline`, "utf8").replace(/\0/g, " ");
      if (cmdline.includes("agent-worker.ts") && !cmdline.includes("agent-doctor")) found.push(Number(entry));
    } catch {
      // gone meanwhile, or not ours to read
    }
  }
  return found;
}

/** Where a command resolves on PATH, like `which`. */
function resolveBin(bin: string): string | null {
  if (isAbsolute(bin) || bin.includes("/")) return existsSync(bin) ? bin : null;
  for (const dir of (childEnvironment().PATH ?? "").split(delimiter)) {
    const candidate = join(dir, bin);
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // not here
    }
  }
  return null;
}

async function main(): Promise<void> {
  console.log("Agent doctor (#449): what the agent worker needs, checked here\n");

  // 1. the worker
  const workers = workerProcesses();
  if (workers.length === 1) ok("agent worker running", `pid ${workers[0]}`);
  else if (workers.length > 1) bad("agent worker running", `${workers.length} of them (pids ${workers.join(", ")})`, "two workers play each agent twice: keep one");
  else
    bad(
      "agent worker running",
      "no process runs scripts/agent-worker.ts here",
      "on Railway `npm start` starts it beside the server (unless AGENT_WORKER=off); on the box, `npm run agent`",
    );

  // 2. the decoder
  try {
    const factory = await loadDecoderFactory();
    factory();
    ok("Armata's decoder loads");
  } catch (error) {
    bad("Armata's decoder", message(error), "npm run armata:fetch");
  }

  // 3. the Claude Code CLI, and one decision (its login)
  const config = childEnvironment().CLAUDE_CONFIG_DIR;
  console.log(`  CLAUDE_CONFIG_DIR: ${config ?? "(unset: the CLI uses ~/.claude)"}`);
  const bin = resolveBin(env.CLAUDE_BIN);
  if (!bin) {
    bad("Claude Code CLI", `\`${env.CLAUDE_BIN}\` is not on the PATH`, "npm run claude:fetch (Railway's build does it), or set CLAUDE_BIN");
  } else {
    const version = spawnSync(bin, ["--version"], { encoding: "utf8", timeout: 30_000 });
    if (version.status === 0) ok("Claude Code CLI", `${bin}, ${version.stdout.trim()}`);
    else bad("Claude Code CLI", `${bin} --version failed: ${(version.stderr || version.stdout || String(version.error ?? "")).trim().slice(-300)}`);
    if (values["no-claude"]) {
      console.log("  (one decision skipped: --no-claude)");
    } else {
      const context = buildBattleContext(BriefingSchema.parse(sampleBriefing));
      const fixture = JSON.parse(readFileSync(join(process.cwd(), "src/lib/armata/fixtures/sample-views.json"), "utf8")) as { views: unknown[] };
      const situation = buildSituation(context, PlainViewSchema.parse(fixture.views[1]));
      const commander = new ClaudeCliCommander({ bin: env.CLAUDE_BIN, model: "haiku", decisionIntervalS: 15, timeoutMs: 90_000 });
      const started = Date.now();
      try {
        const decision = await commander.decide({ context, situation, memory: emptyMemory(), instructions: [] });
        ok("one Claude decision (the CLI's login)", `${decision.orders.length} orders in ${((Date.now() - started) / 1000).toFixed(1)} s, ${commander.model ?? "?"}`);
      } catch (error) {
        bad(
          "one Claude decision (the CLI's login)",
          message(error),
          "not logged in? In this terminal: `claude`, then /login (it lands in CLAUDE_CONFIG_DIR, which the worker reads)",
        );
      }
    }
  }

  // 4. the lobby
  try {
    const response = await fetch(env.ARMATA_LOBBY_URL, { signal: AbortSignal.timeout(10_000) });
    ok("the lobby answers", `${env.ARMATA_LOBBY_URL} → HTTP ${response.status}`);
  } catch (error) {
    bad("the lobby", `${env.ARMATA_LOBBY_URL}: ${message(error)}`, "ARMATA_LOBBY_URL, or this server's network");
  }

  // 5. the agents
  const agents = await agentsHealth();
  console.log(`\nAgents (${agents.length}):`);
  if (!agents.length) console.log("  none: connect one on /agents");
  for (const agent of agents) {
    console.log(
      `\n- ${agent.name} (${agent.commander}${agent.model ? `, ${agent.model}` : ""}${agent.enabled ? "" : ", disabled"}): ${agent.status}` +
        `${agent.statusDetail ? ` — ${agent.statusDetail}` : ""}; worker seen ${ago(agent.lastSeenAt)}`,
    );
    // the worker touches the agents it runs every few seconds
    if (agent.enabled && agent.status !== "offline" && (!agent.lastSeenAt || Date.now() - agent.lastSeenAt.getTime() > 120_000)) {
      bad(`${agent.name}`, `its status is stale: no worker has touched it for ${ago(agent.lastSeenAt).replace(" ago", "")}`, "the worker isn't running (see above)");
    }
    if (!agent.battle) {
      console.log("  no battle yet");
      continue;
    }
    const { battle } = agent;
    console.log(`  latest battle: room ${battle.room}, side ${battle.side}, ${battle.status}, started ${ago(battle.startedAt)}`);
    console.log(
      `  decisions: ${agent.decisions} (failed ${agent.failed}), last ${ago(agent.lastDecisionAt)}; orders sent ${agent.ordersSent}, admitted ${agent.ordersAdmitted}`,
    );
    if (agent.lastError) console.log(`  last error: ${agent.lastError.slice(0, 400)}`);
    if (battle.status === "running" && agent.decisions === 0 && Date.now() - battle.startedAt.getTime() > 60_000) {
      bad(
        `${agent.name}`,
        "playing for over a minute without a single decision recorded",
        "the battle's views don't reach a decision: look at the worker's log lines for this agent (\"the view doesn't read as expected\", \"battle stream dropped\")",
      );
    } else if (agent.decisions > 0 && agent.failed === agent.decisions) {
      bad(`${agent.name}`, "every decision of its latest battle failed", "the last error above says why");
    }
  }

  console.log(problems ? `\n${problems} problem(s) found.` : "\nNothing wrong found here.");
  process.exit(problems ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(message(error));
  process.exit(2);
});
