/**
 * The Railway container's processes (#428): the web server and the agent worker, side by side, so the worker's
 * Claude Code CLI uses the login an admin made in the web terminal (both see the volume's CLAUDE_CONFIG_DIR, and
 * the CLI the build put in vendor/claude-code/ is on their PATH).
 *
 *   node scripts/railway-start.mjs     (railway.ts's start command; the migrations ran before, pre-deploy)
 *
 * SIGTERM / SIGINT go to both; the container ends when the server does. A worker that dies is started again
 * (after 10 s), the server isn't touched. AGENT_WORKER=off runs the server alone.
 */
import { spawn } from "node:child_process";
import { delimiter, join } from "node:path";

const root = join(import.meta.dirname, "..");
const claudeBin = join(root, "vendor", "claude-code", "node_modules", ".bin");
const env = { ...process.env, PATH: `${claudeBin}${delimiter}${process.env.PATH ?? ""}` };
// the standalone server listens on $HOSTNAME, which a container sets to its own name (Railway: "rep-…"): it would
// answer on that address only, and Railway's proxy gets "Application failed to respond". Every interface instead.
const serverEnv = { ...env, HOSTNAME: process.env.LISTEN_HOST || "0.0.0.0" };
let stopping = false;

const server = spawn(process.execPath, [join(root, ".next", "standalone", "server.js")], { cwd: root, env: serverEnv, stdio: "inherit" });
server.on("exit", (code, signal) => {
  stopping = true;
  worker?.kill("SIGTERM");
  console.log(JSON.stringify({ level: signal || code ? "error" : "info", msg: `server exited (${signal ?? code})` }));
  process.exit(code ?? (signal ? 1 : 0));
});

/** @type {import("node:child_process").ChildProcess | null} */
let worker = null;
function startWorker() {
  if (stopping || process.env.AGENT_WORKER === "off") return;
  const tsx = join(root, "node_modules", ".bin", "tsx");
  worker = spawn(tsx, ["--conditions=react-server", join(root, "scripts", "agent-worker.ts")], { cwd: root, env, stdio: "inherit" });
  worker.on("exit", (code, signal) => {
    worker = null;
    if (stopping) return;
    console.log(JSON.stringify({ level: "error", msg: `agent worker exited (${signal ?? code}); starting it again in 10 s` }));
    setTimeout(startWorker, 10_000).unref();
  });
}
startWorker();

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    stopping = true;
    worker?.kill(signal);
    server.kill(signal);
  });
}
