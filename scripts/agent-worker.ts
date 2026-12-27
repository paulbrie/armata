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
 *
 * Agent duels: people ask for two of their agents to fight each other (/agents); the worker hosts each in a private
 * room, one at a time (it alone holds the credentials), and stays in the room until the battle is over.
 */
import { parseArgs } from "node:util";
import pino from "pino";
import { env } from "@/lib/env";
import { lastBuild } from "@/lib/armata/observedBuild";
import { redactOps } from "@/lib/ops/redact";
import { drainOpsSink } from "@/lib/ops/sink";
import { publishWorker } from "@/services/server/opsStoreService";
import { buildLogger, opsSink } from "@/lib/logger";
import { createAgentLogSink } from "@/lib/agent-logs/sink";
import { tmpdir } from "node:os";
import { liveDecoder, type ViewDecoder } from "@/lib/armata/decoder";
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
import { runDuel, type DuelToHost } from "@/lib/armata/duel";
import { claimNextDuel, duelBattleOver, failInterruptedDuels, markDuel, queueSeriesDuels } from "@/services/server/agentDuelsService";

const POLL_MS = 10_000;
/** agent_logs keeps a day; pruned about every hour */
const LOG_KEEP_MS = 24 * 3600_000;
const PRUNE_EVERY_MS = 3600_000;

// stdout as before, and each agent's lines (those with its `agent` binding) to the database, a batch a second
const agentLogSink = createAgentLogSink({
  write: appendAgentLogs,
  onError: (error) => process.stderr.write(`agent-worker: could not write agents' log lines: ${error instanceof Error ? error.message : String(error)}\n`),
});
opsSink.worker();
const log = buildLogger(
  {},
  pino.multistream([
    { level: "trace", stream: process.stdout },
    { level: "trace", stream: agentLogSink.stream },
    { level: "trace", stream: opsSink },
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

function recorderFor(row: AgentRow, lastError: (detail: string) => void): AgentRecorder {
  return {
    status: (update) => {
      if (update.status === "error" && update.detail) lastError(update.detail);
      return setAgentStatus(row.id, update);
    },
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

/** how often the worker looks for a newer decoder at armata.game (#945) */
const DECODER_REFRESH_MS = 10 * 60 * 1000;

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { agent: { type: "string" } } });
  const only = values.agent ?? null;
  const key = env.ARMATA_KEY;
  if (!!key !== !!env.ARMATA_OWNER_EMAIL) throw new Error("Set ARMATA_KEY and ARMATA_OWNER_EMAIL together");
  const duplicates = new Set<string>();
  const online = new Map<string, string>();

  // #945: armata.game's decoder as it is now, looked for again every 10 minutes (a battle starting after a change of
  // theirs reads it; before, the deploy's copy refused their battles until the next deploy)
  const decoder = await liveDecoder({ site: env.ARMATA_SITE_URL, dir: tmpdir(), log });
  const decoderFactory: () => ViewDecoder = () => decoder.current();
  const refreshing = setInterval(() => void decoder.refresh(), DECODER_REFRESH_MS);
  refreshing.unref();
  const running = new Map<string, Running>();
  // Diagnostic observations are separate from the worker's scheduling maps (a runner can return early).
  const startedAt = new Date(Date.now() - process.uptime() * 1000).toISOString();
  const live = new Map<string, string>();
  const connected = new Map<string, string>();
  const seats = new Map<string, { room: string; seat: string | null }>();
  const errors = new Map<string, string>();
  const connection = (id: string, up: boolean) => {
    if (!up) connected.delete(id);
    else if (!connected.has(id)) connected.set(id, new Date().toISOString());
  };
  let publishing = false;
  const heartbeat = async () => {
    if (publishing) return;
    publishing = true;
    try {
      await publishWorker(redactOps({
        startedAt, mode: key ? "registered" : "legacy", build: lastBuild, dropped: opsSink.dropped,
        agents: Object.fromEntries([...running.keys()].map((id) => [id, {
          runningSince: live.get(id) ?? null, onlineSince: connected.get(id) ?? null,
          lastSeat: seats.get(id) ?? null, lastError: errors.get(id) ?? null,
        }])),
      }));
    } catch {
      // Best effort, never delay the worker or log a failing diagnostics write.
    } finally {
      publishing = false;
    }
  };
  setInterval(() => void heartbeat(), 5000).unref();
  void heartbeat();

  const start = (row: AgentRow) => {
    const controller = new AbortController();
    const agentLog = log.child({ agent: row.id, name: row.name });
    agentLog.info({ commander: row.commander, model: row.model, network: row.networkId ?? row.liteNetworkId }, "starting");
    live.set(row.id, new Date().toISOString());
    const done = commanderFor(row)
      .then(
        (commander) =>
          runAgent({
            observeSeat: (room, seat) => { seats.set(row.id, { room, seat }); },
            legacyOnline: (up) => connection(row.id, up),
            lobby: env.ARMATA_LOBBY_URL,
            credential: row.credential,
            registration: key ? {
              key,
              name: row.name,
              online: (id) => {
                connection(row.id, !!id);
                if (id) {
                  online.set(row.id, id);
                  agentLog.info({ ai: id }, "online in Armata lobby");
                }
                else online.delete(row.id);
              },
            } : undefined,
            commander,
            recorder: recorderFor(row, (detail) => { errors.set(row.id, detail); }),
            decoderFactory,
            // #945: a battle whose stream refuses the decoder looks for armata.game's current one at once
            refreshDecoder: () => decoder.refresh(),
            decoderVersion: () => decoder.version(),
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
      .catch((error: unknown) => agentLog.error({ err: error }, "agent stopped"))
      .finally(() => { live.delete(row.id); connected.delete(row.id); });
    running.set(row.id, { controller, version: row.updatedAt.getTime(), done });
  };

  const stop = async (id: string) => {
    const entry = running.get(id);
    if (!entry) return;
    running.delete(id);
    entry.controller.abort();
    await entry.done;
    errors.delete(id);
    seats.delete(id);
  };

  let stopping = false;
  // the agents as last read (their status: one playing elsewhere can't be seated in a duel)
  let agentRows = new Map<string, AgentRow>();
  const duelLog = log.child({ module: "agent-duels" });
  const duelController = new AbortController();
  let dueling: Promise<void> | null = null;

  /** Why an agent can't be seated in a duel now, or null when it can. */
  const unavailable = (agentId: string): string | null => {
    const row = agentRows.get(agentId);
    if (!running.has(agentId) || !row) return "it isn't running in the agent worker (is it enabled?)";
    if (key && !online.has(agentId)) return "it is not online in the Armata lobby";
    if (row.status === "playing") return `it is playing in room ${row.room ?? "?"}`;
    return null;
  };

  const hostDuel = (duel: DuelToHost) =>
    runDuel({
      duel: key ? {
        ...duel,
        red: { ...duel.red, ai: online.get(duel.red.agentId) },
        blue: { ...duel.blue, ai: online.get(duel.blue.agentId) },
      } : duel,
      lobby: env.ARMATA_LOBBY_URL,
      log: duelLog,
      signal: duelController.signal,
      unavailable,
      recorder: {
        hosting: (room) => markDuel(duel.id, { status: "hosting", room }),
        playing: ({ room, battle }) => markDuel(duel.id, { status: "playing", room, battle }),
        finished: ({ status, detail, summary, trace }) => markDuel(duel.id, { status, detail, ...(summary !== undefined ? { summary } : {}), ...(trace ? { trace } : {}) }),
        battleOver: (battle) => duelBattleOver(battle, [duel.blue.agentId, duel.red.agentId]),
      },
    });

  /** Claims the next queued duel and hosts it, unless one is under way (one at a time). */
  const nextDuel = () => {
    if (dueling || stopping) return;
    dueling = (async () => {
      // #945: each active series' next duel (sides swapped), once its last is over: the arena never stops
      await queueSeriesDuels();
      const duel = await claimNextDuel();
      if (duel) await hostDuel(duel);
    })()
      .catch((error: unknown) => duelLog.error({ err: error }, "could not host a duel"))
      .finally(() => (dueling = null));
  };

  await markAgentsOffline();
  // a duel the whole worker was hosting when it stopped is over: its room went with it (a worker for one agent hosts none)
  if (!only) {
    const interrupted = await failInterruptedDuels("The agent worker stopped during the duel");
    if (interrupted) duelLog.warn({ interrupted }, "duels failed: the worker stopped during them");
  }
  shutdown = async () => {
    if (stopping) return;
    stopping = true;
    log.info("stopping");
    duelController.abort();
    await dueling;
    await Promise.all([...running.keys()].map(stop));
    await markAgentsOffline().catch(() => {});
    await finish(0);
  };

  log.info({ lobby: env.ARMATA_LOBBY_URL, only }, "agent worker up");
  let prunedAt = 0;
  while (!stopping) {
    if (Date.now() - prunedAt > PRUNE_EVERY_MS) {
      prunedAt = Date.now();
      await pruneAgentLogs(new Date(Date.now() - LOG_KEEP_MS)).catch((error: unknown) => log.warn({ err: error }, "could not prune the agents' log"));
    }
    try {
      const enabled = await listRunnableAgents(env.ARMATA_OWNER_EMAIL);
      const names = new Set<string>();
      const rows: AgentRow[] = [];
      for (const row of enabled) {
        const name = row.name.toLowerCase();
        if (key && names.has(name)) {
          if (!duplicates.has(row.id)) {
            await stop(row.id);
            await setAgentStatus(row.id, { status: "error", room: null, detail: "Another enabled agent uses this Armata name. Choose a unique name." });
            duplicates.add(row.id);
          }
          continue;
        }
        duplicates.delete(row.id);
        names.add(name);
        if (!only || row.id === only) rows.push(row);
      }
      const wanted = new Map(rows.map((row) => [row.id, row]));
      agentRows = wanted;
      for (const [id, entry] of running) {
        const row = wanted.get(id);
        // disabled, removed, or its settings changed: stop it (a changed one starts again below)
        if (!row || row.updatedAt.getTime() !== entry.version) await stop(id);
      }
      for (const row of rows) if (!running.has(row.id)) start(row);
      await touchAgents([...running.keys()]);
      // a worker for one agent can't seat a duel's two: duels wait for the whole worker
      if (!only) nextDuel();
    } catch (error) {
      log.error({ err: error }, "could not read the agents");
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

async function finish(code: number) {
  await agentLogSink.close().catch(() => {});
  await drainOpsSink(opsSink);
  process.exit(code);
}

// Signals can arrive while the decoder or startup database checks are pending.
let shutdown = () => finish(0);
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());

let crashing = false;
async function crash(error: unknown) {
  if (crashing) return;
  crashing = true;
  log.fatal({ err: error }, error instanceof Error ? error.message : String(error));
  await finish(1);
}

process.on("uncaughtException", crash);
process.on("unhandledRejection", crash);
main().catch(crash);
