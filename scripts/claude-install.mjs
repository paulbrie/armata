/**
 * Installs the Claude Code CLI (the agent worker's Claude commanders; the web terminal's `claude` + `/login`) into
 * vendor/claude-code/bin/claude, with Anthropic's native installer (#450):
 *
 *   npm run claude:fetch      (the Railway build runs it: scripts/railway-fetch.mjs)
 *
 * The installer (https://claude.ai/install.sh) puts the CLI under $HOME (~/.local/share/claude/versions/…, linked
 * from ~/.local/bin/claude). A Railway image keeps only the app's folder from its build, so the installer runs with
 * HOME in a scratch folder here, and the binary it installed is copied to vendor/claude-code/bin/ (gitignored),
 * which scripts/railway-start.mjs puts on the server's and the worker's PATH. CLAUDE_CONFIG_DIR is left out of
 * the installer's environment: the login lives on the volume at run time, not in the build.
 * Needs bash and curl (or wget); CLAUDE_INSTALL_TARGET picks a version (`stable`, `latest`, `2.1.3`; default latest).
 */
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const INSTALLER_URL = "https://claude.ai/install.sh";
const dir = join(import.meta.dirname, "..", "vendor", "claude-code");
const home = join(dir, "install-home");
const target = join(dir, "bin", "claude");

rmSync(home, { recursive: true, force: true });
mkdirSync(home, { recursive: true });
try {
  const response = await fetch(INSTALLER_URL);
  if (!response.ok) throw new Error(`${INSTALLER_URL}: HTTP ${response.status}`);
  const script = join(home, "install.sh");
  writeFileSync(script, await response.text());

  const env = { ...process.env, HOME: home };
  delete env.CLAUDE_CONFIG_DIR;
  delete env.XDG_DATA_HOME;
  delete env.XDG_CONFIG_HOME;
  delete env.XDG_CACHE_HOME;
  delete env.XDG_STATE_HOME;
  const version = process.env.CLAUDE_INSTALL_TARGET;
  const run = spawnSync("bash", [script, ...(version ? [version] : [])], { cwd: home, env, stdio: "inherit" });
  if (run.status !== 0) throw new Error(`the installer failed (${run.signal ?? run.status})`);

  const installed = join(home, ".local", "bin", "claude");
  if (!existsSync(installed)) throw new Error(`the installer left no ${installed}`);
  mkdirSync(join(dir, "bin"), { recursive: true });
  // copied aside, then renamed: a worker running the old one is never handed half a file
  copyFileSync(realpathSync(installed), `${target}.part`);
  chmodSync(`${target}.part`, 0o755);
  renameSync(`${target}.part`, target);

  // in the scratch home too: nothing of the build's lands in the real CLAUDE_CONFIG_DIR
  const check = spawnSync(target, ["--version"], { encoding: "utf8", env: { ...env, DISABLE_AUTOUPDATER: "1" } });
  if (check.status !== 0) throw new Error(`${target} --version failed: ${check.stderr || check.status}`);
  console.log(`[claude-install] ${check.stdout.trim()} in ${target}`);
} catch (error) {
  console.error(`[claude-install] ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
} finally {
  rmSync(home, { recursive: true, force: true });
}

