import { batch } from "subjecto";
import { $terminal } from "@/store/subjects";
import { agentsErrorMessage } from "@/store/handlers/agents";
import { ApiError } from "@/services/client/base-api-client";

// $terminal: the admins' web terminal (#428). No I/O here.

export function handleTerminalChecking(): void {
  batch(() => {
    const state = $terminal.getValue();
    state.status = "checking";
    state.error = null;
  });
}

/** Whether the server has its terminal on. */
export function handleTerminalChecked(enabled: boolean): void {
  batch(() => {
    const state = $terminal.getValue();
    state.status = enabled ? "ready" : "off";
    state.error = null;
  });
}

export function handleTerminalOpening(): void {
  batch(() => {
    const state = $terminal.getValue();
    state.status = "opening";
    state.id = null;
    state.exitCode = null;
    state.error = null;
  });
}

export function handleTerminalOpened(id: string): void {
  batch(() => {
    const state = $terminal.getValue();
    state.status = "open";
    state.id = id;
  });
}

export function handleTerminalEnded(exitCode: number | null): void {
  batch(() => {
    const state = $terminal.getValue();
    state.status = "ended";
    state.id = null;
    state.exitCode = exitCode;
  });
}

/** The page left: no shell shown (the server's stays). */
export function handleTerminalLeft(): void {
  batch(() => {
    const state = $terminal.getValue();
    state.status = "idle";
    state.id = null;
    state.error = null;
  });
}

export function handleTerminalFailed(error: unknown): void {
  batch(() => {
    const state = $terminal.getValue();
    if (error instanceof ApiError && error.status === 503) {
      // the server's terminal is off (ADMIN_TERMINAL)
      state.status = "off";
      state.error = null;
      return;
    }
    state.status = state.id ? "open" : "error";
    state.error = agentsErrorMessage(error);
  });
}
