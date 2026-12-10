/**
 * The agent worker: plays every enabled agent's seat in Armata and records its battles and decisions.
 *
 *   npm run agent                  every enabled agent (re-read every 10 s: new, changed, disabled ones follow)
 *   npm run agent -- --agent <id>  only that one
 *
 * Needs Armata's decoder (`npm run armata:fetch`), the database, and for Claude commanders the Claude Code
 * CLI (CLAUDE_BIN, default `claude`). Runs with `--conditions=react-server` so `import "server-only"` resolves.
 *
 * Each agent's log lines also go to the database (agent_logs, a day's worth), for its page to show live (#448).
 */
import { parseArgs } from "node:util";
import pino from "pino";
import { env } from "@/lib/env";
import { buildLogger } from "@/lib/logger";
import { createAgentLogSink } from "@/lib/agent-logs/sink";
import { loadDecoderFactory, type ViewDecoder } from "@/lib/armata/decoder";
import { runAgent, type AgentRecorder } from "@/lib/armata/runner";
import { ClaudeCliCommander } from "@/lib/armata/commanders/claude-cli";
import { ScriptedCommander } from "@/lib/armata/commanders/scripted";
import type { Commander } from "@/lib/armata/commanders/types";
import { TnnCommander } from "@/lib/armata/tnn/commander";
import type { AgentRow } from "@/lib/db/schema";
import { agentDoctrine, agentGeneralInstructions, listRunnableAgents, markAgentsOffline, setAgentStatus, touchAgents } from "@/services/server/agentsService";
import { finishBattle, recordDecision, setBattleLive, startBattle } from "@/services/server/battlesService";
import { battleInstructions } from "@/services/server/agentMessagesService";
import { getNetworkRow } from "@/services/server/tnnService";
import { getLiteNetworkForAgent } from "@/services/server/liteNetworksService";
import { LiteCommander } from "@/lib/lite/armata/live";
import { appendAgentLogs, pruneAgentLogs } from "@/services/server/agentLogsService";

const POLL_MS = 10_000;
/** agent_logs keeps a day; pruned about every hour */
const LOG_KEEP_MS = 24 * 3600_000;
const PRUNE_EVERY_MS = 3600_000;

// stdout as before, and each agent's lines (those with its `agent` binding) to the database, a batch a second
const agentLogSink = createAgentLogSink({
  write: appendAgentLogs,
  onError: (error) => process.stderr.write(`agent-worker: could not write agents' log lines: ${error instanceof Error ? error.message : String(error)}\n`),
});
const log = buildLogger(
  {},
  pino.multistream([
    { level: "trace", stream: process.stdout },
    { level: "trace", stream: agentLogSink.stream },
  ]),
).child({ module: "agent-worker" });

interface Running {
  controller: AbortController;
  version: number;
  done: Promise<void>;
}

async function commanderFor(row: AgentRow): Promise<Commander> {
  if (row.commander === "scripted") return new ScriptedCommander();
  if (row.commander === "tnn") {
    const network = row.networkId ? await getNetworkRow(row.networkId) : null;
    if (!network) throw new Error("No network to play: pick one on the Agents page");
    // throws for a network trained on other inputs than this code's
    return new TnnCommander({ name: network.name, hidden: network.hidden, weights: network.weights, inputVersion: network.inputVersion });
  }
  if (row.commander === "lite") {
    // #767: a save from /training (its commander and one network per kind), playing the seat every second
    const network = row.liteNetworkId ? await getLiteNetworkForAgent(row.liteNetworkId) : null;
    if (!network) throw new Error("No network to play: pick one from Training on the Agents page");
    return new LiteCommander(network.name, network.save);
  }
  // the agent's own doctrine (#442), read before each decision: saving it doesn't restart the agent
  return new ClaudeCliCommander({ bin: env.CLAUDE_BIN, model: row.model, decisionIntervalS: row.decisionIntervalS, doctrine: () => agentDoctrine(row.id) });
}

function recorderFor(row: AgentRow): AgentRecorder {
  return {
    status: (update) => setAgentStatus(row.id, update),
    battleStarted: ({ room, ticket, briefing, context }) =>
      startBattle({
        agentId: row.id,
        room,
        battle: ticket.battle,
        address: ticket.address,
        playerId: ticket.player,
        api: briefing.api,
        context,
      }),
    decision: async (battleId, record) => {
      await recordDecision(battleId, record);
    },
    live: (battleId, state) => setBattleLive(battleId, state),
    battleEnded: (battleId, outcome) => finishBattle(battleId, outcome),
    instructions: (battleId, afterId) => battleInstructions(battleId, afterId),
    generalInstructions: () => agentGeneralInstructions(row.id),
  };
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { agent: { type: "string" } } });
  const only = values.agent ?? null;

  const decoderFactory: () => ViewDecoder = await loadDecoderFactory();
  const running = new Map<string, Running>();

  const start = (row: AgentRow) => {
    const controller = new AbortController();
    const agentLog = log.child({ agent: row.id, name: row.name });
    agentLog.info({ commander: row.commander, model: row.model, network: row.networkId ?? row.liteNetworkId }, "starting");
    const done = commanderFor(row)
      .then(
        (commander) =>
          runAgent({
            lobby: env.ARMATA_LOBBY_URL,
            credential: row.credential,
            commander,
            recorder: recorderFor(row),
            decoderFactory,
            decisionIntervalMs: row.decisionIntervalS * 1000,
            log: agentLog,
            signal: controller.signal,
          }),
        // no commander (a tnn agent without its network): say so on the agent, and wait for its settings to change
        async (error: unknown) => {
          agentLog.warn({ err: error }, "no commander");
          await setAgentStatus(row.id, { status: "error", detail: error instanceof Error ? error.message : String(error), room: null });
        },
      )
      .catch((error: unknown) => agentLog.error({ err: error }, "agent stopped"));
    running.set(row.id, { controller, version: row.updatedAt.getTime(), done });
  };

  const stop = async (id: string) => {
    const entry = running.get(id);
    if (!entry) return;
    running.delete(id);
    entry.controller.abort();
    await entry.done;
  };

  await markAgentsOffline();
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    log.info("stopping");
    await Promise.all([...running.keys()].map(stop));
    await markAgentsOffline().catch(() => {});
    await agentLogSink.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  log.info({ lobby: env.ARMATA_LOBBY_URL, only }, "agent worker up");
  let prunedAt = 0;
  while (!stopping) {
    if (Date.now() - prunedAt > PRUNE_EVERY_MS) {
      prunedAt = Date.now();
      await pruneAgentLogs(new Date(Date.now() - LOG_KEEP_MS)).catch((error: unknown) => log.warn({ err: error }, "could not prune the agents' log"));
    }
    try {
      const rows = (await listRunnableAgents()).filter((row) => !only || row.id === only);
      const wanted = new Map(rows.map((row) => [row.id, row]));
      for (const [id, entry] of running) {
        const row = wanted.get(id);
        // disabled, removed, or its settings changed: stop it (a changed one starts again below)
        if (!row || row.updatedAt.getTime() !== entry.version) await stop(id);
      }
      for (const row of rows) if (!running.has(row.id)) start(row);
      await touchAgents([...running.keys()]);
    } catch (error) {
      log.error({ err: error }, "could not read the agents");
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

main().catch(async (error: unknown) => {
  log.fatal({ err: error }, error instanceof Error ? error.message : String(error));
  await agentLogSink.close().catch(() => {});
  process.exit(1);
});
