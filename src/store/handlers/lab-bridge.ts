import { batch } from "subjecto";
import { $labBridge, initialLabBridgeState } from "@/store/subjects";
import type { BridgeWindowState, LabBridgeLogLine } from "@/store/types";
import type { PublicLabBridge } from "@/schemas/entities/lab-bridge";

/** The log keeps this many lines. */
export const MAX_LOG = 100;
let lineId = 0;

export function handleBridgeConnecting(): void {
  batch(() => {
    const state = $labBridge.getValue();
    state.phase = "connecting";
    state.error = null;
  });
}

/** A pairing made here (its code to show), or found again after a reload (no code: it was shown once). */
export function handleBridgeOpened(bridge: Pick<PublicLabBridge, "id" | "agent" | "codeExpiresAt">, code: string | null): void {
  batch(() => {
    const state = $labBridge.getValue();
    state.id = bridge.id;
    state.code = code;
    state.codeExpiresAt = bridge.codeExpiresAt;
    state.agent = bridge.agent;
    state.phase = bridge.agent ? "paired" : "waiting";
    state.online = true;
    state.error = null;
  });
}

/** The pairing as the server has it now (an agent claimed it). */
export function handleBridgeStatus(bridge: PublicLabBridge): void {
  batch(() => {
    const state = $labBridge.getValue();
    if (state.id !== bridge.id) return;
    state.online = true;
    if (bridge.agent && state.phase !== "paired") {
      state.phase = "paired";
      state.code = null;
      state.codeExpiresAt = null;
    }
    state.agent = bridge.agent;
  });
}

export function handleBridgeOnline(online: boolean): void {
  const state = $labBridge.getValue();
  if (state.online !== online) state.online = online;
}

export function handleBridgeLog(line: Omit<LabBridgeLogLine, "id" | "at" | "failed"> & { failed?: boolean }): void {
  const state = $labBridge.getValue();
  const next = [...state.log, { id: ++lineId, at: new Date().toISOString(), failed: false, ...line }];
  state.log = next.length > MAX_LOG ? next.slice(next.length - MAX_LOG) : next;
}

export function handleBridgeExam(exam: { network: string; played: number; games: number } | null): void {
  $labBridge.getValue().exam = exam;
}

export function handleBridgeExamGame(): void {
  const exam = $labBridge.getValue().exam;
  if (exam) exam.played += 1;
}

/** The bridge is off (disconnected here, ended elsewhere, or it couldn't start): the log stays to read. */
export function handleBridgeOff(error: string | null = null): void {
  batch(() => {
    const state = $labBridge.getValue();
    const { log, window } = state;
    Object.assign(state, initialLabBridgeState(), { log, error, window });
  });
}

/** The floating window moved, or folded / unfolded. */
export function handleBridgeWindow(patch: Partial<BridgeWindowState>): void {
  const state = $labBridge.getValue();
  state.window = { ...state.window, ...patch };
}
