import { $terminal } from "@/store/subjects";
import {
  handleTerminalChecked,
  handleTerminalChecking,
  handleTerminalEnded,
  handleTerminalFailed,
  handleTerminalLeft,
  handleTerminalOpened,
  handleTerminalOpening,
} from "@/store/handlers/terminal";
import { ApiError } from "@/services/client/base-api-client";
import { terminalApiClient } from "@/services/client/terminal-api-client";
import type { TerminalSize } from "@/schemas/api/terminal";

/**
 * The admins' web terminal (#428): a shell on the server. What it writes goes to the page's terminal (`sink`, an
 * xterm), not to the store; $terminal says whether a shell is open. One shell per page.
 */

/** Where the shell's bytes go: the page's terminal. */
export type TerminalSink = (bytes: Uint8Array) => void;

let sink: TerminalSink | null = null;
/** the shell whose output is being read: a newer one (or a close) stops the old loop */
let reading: string | null = null;
/** keys typed while the last ones are on their way: sent next, in one call, in order */
let pending = "";
let sending: Promise<void> | null = null;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function decode(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Whether this server has its terminal on (ADMIN_TERMINAL), to show the page's state. */
export async function checkTerminal(): Promise<void> {
  if ($terminal.getValue().status === "checking") return;
  handleTerminalChecking();
  try {
    const { enabled } = await terminalApiClient.list();
    handleTerminalChecked(enabled);
  } catch (error) {
    handleTerminalFailed(error);
  }
}

/**
 * Connects the page terminal to a shell: the one still running from before (a reload: its recent output is
 * replayed), else a new one of the terminal's size. Its output goes to `to` until it ends or is closed.
 */
export async function openTerminal(size: TerminalSize, to: TerminalSink, options: { fresh?: boolean } = {}): Promise<void> {
  const { status } = $terminal.getValue();
  if (status === "opening" || status === "open") return;
  handleTerminalOpening();
  sink = to;
  try {
    const running = options.fresh ? undefined : (await terminalApiClient.list()).terminals.find((terminal) => !terminal.ended);
    const id = running?.id ?? (await terminalApiClient.open(size)).terminal.id;
    handleTerminalOpened(id);
    if (running) void resizeTerminal(size);
    void readOutput(id);
  } catch (error) {
    handleTerminalFailed(error);
  }
}

async function readOutput(id: string): Promise<void> {
  reading = id;
  let after = 0;
  let failures = 0;
  while (reading === id) {
    try {
      const output = await terminalApiClient.output(id, after);
      if (reading !== id) return;
      failures = 0;
      if (output.data) sink?.(decode(output.data));
      after = output.next;
      if (output.ended) {
        reading = null;
        handleTerminalEnded(output.exitCode);
        return;
      }
    } catch (error) {
      if (reading !== id) return;
      // gone: the server restarted (the shells end with it), or it was closed elsewhere
      if (error instanceof ApiError && error.status === 404) {
        reading = null;
        handleTerminalEnded(null);
        return;
      }
      failures += 1;
      if (failures >= 5) {
        handleTerminalFailed(error);
        failures = 0;
      }
      await pause(Math.min(5_000, 500 * failures));
    }
  }
}

/** Keys for the shell (what the page's terminal sends as they're typed). */
export function sendTerminalInput(data: string): Promise<void> {
  const { id } = $terminal.getValue();
  if (!id || !data) return Promise.resolve();
  pending += data;
  sending ??= (async () => {
    try {
      while (pending) {
        const batch = pending.slice(0, 32 * 1024);
        pending = pending.slice(batch.length);
        await terminalApiClient.input(id, batch);
      }
    } catch (error) {
      pending = "";
      handleTerminalFailed(error);
    } finally {
      sending = null;
    }
  })();
  return sending;
}

/** The page terminal's new size. */
export async function resizeTerminal(size: TerminalSize): Promise<void> {
  const { id } = $terminal.getValue();
  if (!id) return;
  try {
    await terminalApiClient.resize(id, size);
  } catch {
    // the next resize tries again; the shell keeps its last size
  }
}

/** Ends the shell (and what runs in it). */
export async function closeTerminal(): Promise<void> {
  const { id } = $terminal.getValue();
  reading = null;
  pending = "";
  if (!id) return;
  handleTerminalEnded(null);
  try {
    await terminalApiClient.close(id);
  } catch {
    // already gone
  }
}

/** The page is leaving: stop reading. The shell stays (the page connects to it again) until it idles out. */
export function leaveTerminal(): void {
  reading = null;
  sink = null;
  pending = "";
  handleTerminalLeft();
}
