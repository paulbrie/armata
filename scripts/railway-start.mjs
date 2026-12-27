/**
 * The production processes (#428): the web server and the agent worker, side by side, so the worker's
 * Claude Code CLI uses the login an admin made in the web terminal (both see the volume's CLAUDE_CONFIG_DIR, and
 * the CLI the build put in vendor/claude-code/ is on their PATH).
 *
 *   node scripts/railway-start.mjs     (railway.ts's start command; the migrations ran before, pre-deploy)
 *   npm start                          (migrates, then this: what a service connected from Railway's dashboard runs)
 *
 * SIGTERM / SIGINT go to both; the container ends when the server does. A worker that dies is started again
 * (after 10 s), the server isn't touched. The worker runs on Railway (RAILWAY_PROJECT_ID, …) unless AGENT_WORKER=off,
 * and elsewhere only with AGENT_WORKER=on (on the box it's `npm run agent`, and two workers would play each agent
 * twice). Without it nobody joins an AI's seat: the game shows "Waiting for program" (#443).
 */
import { spawn } from "node:child_process";
import { delimiter, join } from "node:path";

const root = join(import.meta.dirname, "..");
// the CLI the build installed (scripts/claude-install.mjs, #450); it doesn't update itself (a new deploy does)
const claudeBin = join(root, "vendor", "claude-code", "bin");
const env = { ...process.env, PATH: `${claudeBin}${delimiter}${process.env.PATH ?? ""}`, DISABLE_AUTOUPDATER: process.env.DISABLE_AUTOUPDATER || "1" };
// the standalone server listens on $HOSTNAME, which a container sets to its own name (Railway: "rep-…"): it would
// answer on that address only, and Railway's proxy gets "Application failed to respond". Every interface instead.
const serverEnv = { ...env, HOSTNAME: process.env.LISTEN_HOST || "0.0.0.0", PORT: process.env.PORT || "3022" };
// Only the worker should inherit the Armata owner key.
serverEnv.OPS_KEY_PRESENT = env.ARMATA_KEY ? "1" : "0";
delete serverEnv.ARMATA_KEY;
const onRailway = Boolean(process.env.RAILWAY_PROJECT_ID || process.env.RAILWAY_ENVIRONMENT_ID || process.env.RAILWAY_SERVICE_ID);
const workerWanted = process.env.AGENT_WORKER ? process.env.AGENT_WORKER === "on" : onRailway;
let stopping = false;

const server = spawn(process.execPath, [join(root, ".next", "standalone", "server.js")], { cwd: root, env: serverEnv, stdio: "inherit" });
server.on("exit", (code, signal) => {
  // after our own SIGTERM (a deploy, a stop) the server's 143 isn't an error
  const asked = stopping;
  stopping = true;
  worker?.kill("SIGTERM");
  console.log(JSON.stringify({ level: !asked && (signal || code) ? "error" : "info", msg: `server exited (${signal ?? code})` }));
  process.exit(code ?? (signal ? 1 : 0));
});

/** @type {import("node:child_process").ChildProcess | null} */
let worker = null;
function startWorker() {
  if (stopping || !workerWanted) return;
  const tsx = join(root, "node_modules", ".bin", "tsx");
  worker = spawn(tsx, ["--conditions=react-server", join(root, "scripts", "agent-worker.ts")], { cwd: root, env, stdio: "inherit" });
  worker.on("exit", (code, signal) => {
    worker = null;
    if (stopping) return;
    console.log(JSON.stringify({ level: "error", msg: `agent worker exited (${signal ?? code}); starting it again in 10 s` }));
    setTimeout(startWorker, 10_000).unref();
  });
}
if (!workerWanted) console.log(JSON.stringify({ level: "info", msg: "agent worker off (AGENT_WORKER=on starts it beside the server)" }));
startWorker();

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    stopping = true;
    worker?.kill(signal);
    server.kill(signal);
  });
}
