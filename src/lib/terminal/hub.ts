import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, readlinkSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { ConflictError, NotFoundError } from "@/lib/errors";

/**
 * The admin's web terminal (#428), live: shells on the server, each on its own pseudo-terminal, so interactive
 * programs (the Claude Code CLI's login) work in the browser. util-linux's `script` gives the pseudo-terminal (no
 * native module to build; -e: the shell's exit code); `stty -F` on it resizes it. Output is kept per session (the last KEEP_BYTES) and read
 * by long-polls from a byte offset; input is written as the browser's keys come. In memory, in this process: a
 * restart ends the shells. No HTTP here; terminalService and the routes use the one instance, `terminalHub`.
 */

/** The longest a look for output waits. */
export const MAX_WAIT_MS = 25_000;
/** Output kept per session: a look from further back gets what's left. */
export const KEEP_BYTES = 512 * 1024;
/** A session nobody looked at or typed in for this long is closed. */
export const IDLE_MS = 30 * 60_000;
/** An ended session's last output stays readable this long. */
export const ENDED_MS = 5 * 60_000;
export const MAX_SESSIONS = 4;
export const MAX_INPUT = 64 * 1024;

export interface TerminalSize {
  cols: number;
  rows: number;
}

export interface TerminalInfo {
  id: string;
  startedAt: string;
  ended: boolean;
  exitCode: number | null;
}

export interface TerminalOutput {
  /** what came after the asked offset, base64 (bytes: a character may straddle two looks) */
  data: string;
  /** the offset to ask from next */
  next: number;
  ended: boolean;
  exitCode: number | null;
}

interface Session {
  id: string;
  owner: string;
  child: ChildProcess;
  startedAt: Date;
  /** the bytes from `start` to `start + kept.length` */
  kept: Buffer;
  start: number;
  ended: boolean;
  exitCode: number | null;
  endedAt: number | null;
  lastSeen: number;
  waiters: Set<() => void>;
  pty: string | null;
}

export interface SpawnOptions {
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** the shell; default bash, else sh */
  shell?: string;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, Math.round(value)));

/** The pseudo-terminal `script` gave its shell: its first child's standard input. Linux only (/proc). */
function ptyOf(scriptPid: number | undefined): string | null {
  if (!scriptPid) return null;
  try {
    const children = readFileSync(`/proc/${scriptPid}/task/${scriptPid}/children`, "utf8").trim().split(/\s+/);
    const tty = readlinkSync(`/proc/${children[0]}/fd/0`);
    return tty.startsWith("/dev/pts/") ? tty : null;
  } catch {
    return null;
  }
}

export class TerminalHub {
  private sessions = new Map<string, Session>();
  private sweeper: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly now: () => number = Date.now) {}

  list(owner: string): TerminalInfo[] {
    this.sweep();
    return [...this.sessions.values()].filter((session) => session.owner === owner).map(info);
  }

  open(owner: string, size: TerminalSize, options: SpawnOptions): TerminalInfo {
    this.sweep();
    if ([...this.sessions.values()].filter((session) => !session.ended).length >= MAX_SESSIONS) {
      throw new ConflictError(`At most ${MAX_SESSIONS} terminals at once: close one first`);
    }
    const cols = clamp(size.cols, 20, 400);
    const rows = clamp(size.rows, 5, 200);
    // not a login shell: /etc/profile would reset PATH (the CLI the build installed is on the server's)
    const shell = options.shell ?? (existsSync("/bin/bash") ? "/bin/bash" : "/bin/sh");
    const child = spawn("script", ["-qefc", `stty cols ${cols} rows ${rows} 2>/dev/null; exec ${shell}`, "/dev/null"], {
      cwd: options.cwd,
      env: { ...options.env, TERM: "xterm-256color", COLORTERM: "truecolor" },
      stdio: ["pipe", "pipe", "pipe"],
      // its own process group: closing kills the shell and what it started
      detached: true,
    });
    const session: Session = {
      id: randomUUID(),
      owner,
      child,
      startedAt: new Date(this.now()),
      kept: Buffer.alloc(0),
      start: 0,
      ended: false,
      exitCode: null,
      endedAt: null,
      lastSeen: this.now(),
      waiters: new Set(),
      pty: null,
    };
    const append = (chunk: Buffer) => {
      let kept = Buffer.concat([session.kept, chunk]);
      if (kept.length > KEEP_BYTES) {
        session.start += kept.length - KEEP_BYTES;
        kept = kept.subarray(kept.length - KEEP_BYTES);
      }
      session.kept = kept;
      wake(session);
    };
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    const end = (code: number | null) => {
      if (session.ended) return;
      session.ended = true;
      session.exitCode = code;
      session.endedAt = this.now();
      wake(session);
    };
    child.on("exit", (code) => end(code));
    child.on("error", (error) => {
      append(Buffer.from(`\r\n[the terminal could not start: ${error.message}]\r\n`));
      end(null);
    });
    this.sessions.set(session.id, session);
    this.startSweeper();
    return info(session);
  }

  /** What came after `after`, at once if there's some, else when some comes, the shell ends, or the wait ends. */
  async output(owner: string, id: string, after: number, options: { waitMs?: number; signal?: AbortSignal } = {}): Promise<TerminalOutput> {
    const session = this.get(owner, id);
    session.lastSeen = this.now();
    const end = session.start + session.kept.length;
    if (after >= end && !session.ended) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          session.waiters.delete(done);
          options.signal?.removeEventListener("abort", done);
          resolve();
        };
        const timer = setTimeout(done, Math.min(options.waitMs ?? MAX_WAIT_MS, MAX_WAIT_MS));
        session.waiters.add(done);
        options.signal?.addEventListener("abort", done);
      });
    }
    const from = Math.max(after, session.start);
    const next = session.start + session.kept.length;
    const data = from < next ? session.kept.subarray(from - session.start).toString("base64") : "";
    return { data, next, ended: session.ended, exitCode: session.exitCode };
  }

  write(owner: string, id: string, data: string): void {
    const session = this.get(owner, id);
    if (session.ended) throw new ConflictError("This terminal has ended");
    session.lastSeen = this.now();
    session.child.stdin?.write(data);
  }

  /** Resizes the shell's terminal: the programs in it hear of it (SIGWINCH) and redraw. */
  resize(owner: string, id: string, size: TerminalSize): void {
    const session = this.get(owner, id);
    if (session.ended) return;
    session.pty ??= ptyOf(session.child.pid);
    if (!session.pty) return;
    spawnSync("stty", ["-F", session.pty, "cols", String(clamp(size.cols, 20, 400)), "rows", String(clamp(size.rows, 5, 200))], {
      stdio: "ignore",
      timeout: 2_000,
    });
  }

  close(owner: string, id: string): void {
    const session = this.get(owner, id);
    this.kill(session);
    this.sessions.delete(session.id);
    wake(session);
  }

  /** Every session, for a shutdown. */
  closeAll(): void {
    for (const session of this.sessions.values()) this.kill(session);
    this.sessions.clear();
  }

  private get(owner: string, id: string): Session {
    const session = this.sessions.get(id);
    if (!session || session.owner !== owner) throw new NotFoundError("Terminal not found");
    return session;
  }

  private kill(session: Session): void {
    if (session.ended || !session.child.pid) return;
    try {
      process.kill(-session.child.pid, "SIGHUP");
    } catch {
      // already gone
    }
    const pid = session.child.pid;
    setTimeout(() => {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        // gone
      }
    }, 2_000).unref();
  }

  /** Closes the idle sessions and forgets the ended ones once their output had time to be read. */
  sweep(): void {
    const now = this.now();
    for (const session of this.sessions.values()) {
      if (session.ended && session.endedAt !== null && now - session.endedAt > ENDED_MS) this.sessions.delete(session.id);
      else if (!session.ended && now - session.lastSeen > IDLE_MS) {
        this.kill(session);
        this.sessions.delete(session.id);
      }
    }
    if (this.sessions.size === 0 && this.sweeper) {
      clearInterval(this.sweeper);
      this.sweeper = null;
    }
  }

  private startSweeper(): void {
    if (this.sweeper) return;
    this.sweeper = setInterval(() => this.sweep(), 60_000);
    this.sweeper.unref();
  }
}

function info(session: Session): TerminalInfo {
  return { id: session.id, startedAt: session.startedAt.toISOString(), ended: session.ended, exitCode: session.exitCode };
}

function wake(session: Session): void {
  for (const waiter of [...session.waiters]) waiter();
}

const holder = globalThis as typeof globalThis & { __armataTerminalHub?: TerminalHub };
/** The process's one hub (kept on globalThis: the dev server reloads modules, the shells live on). */
export const terminalHub: TerminalHub = (holder.__armataTerminalHub ??= new TerminalHub());
