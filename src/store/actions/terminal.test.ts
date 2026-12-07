import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { $terminal, initialTerminalState } from "@/store/subjects";
import { checkTerminal, closeTerminal, leaveTerminal, openTerminal, sendTerminalInput } from "@/store/actions/terminal";
import { terminalApiClient } from "@/services/client/terminal-api-client";
import { ApiError } from "@/services/client/base-api-client";

const ID = "22222222-2222-4222-8222-222222222222";
const OLD = "33333333-3333-4333-8333-333333333333";
const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
const text = (bytes: Uint8Array[]) => bytes.map((chunk) => Buffer.from(chunk).toString("utf8")).join("");
const info = (id: string, ended = false) => ({ id, startedAt: "2026-12-07T15:00:00.000Z", ended, exitCode: null });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("terminal actions (the admins' web terminal)", () => {
  beforeEach(() => {
    $terminal.next(initialTerminalState());
    vi.restoreAllMocks();
  });
  afterEach(() => leaveTerminal());

  it("says when the server has its terminal off", async () => {
    vi.spyOn(terminalApiClient, "list").mockResolvedValue({ enabled: false, terminals: [] });
    await checkTerminal();
    expect($terminal.getValue().status).toBe("off");
    vi.spyOn(terminalApiClient, "open").mockRejectedValue(new ApiError("off", 503, "unavailable"));
    vi.spyOn(terminalApiClient, "list").mockResolvedValue({ enabled: true, terminals: [] });
    await openTerminal({ cols: 80, rows: 24 }, () => {});
    expect($terminal.getValue().status).toBe("off");
  });

  it("opens a shell, writes its output to the page's terminal, and reports its end", async () => {
    vi.spyOn(terminalApiClient, "list").mockResolvedValue({ enabled: true, terminals: [info(OLD, true)] });
    const open = vi.spyOn(terminalApiClient, "open").mockResolvedValue({ terminal: info(ID) });
    const output = vi
      .spyOn(terminalApiClient, "output")
      .mockResolvedValueOnce({ data: b64("$ "), next: 2, ended: false, exitCode: null })
      .mockResolvedValueOnce({ data: b64("bye\r\n"), next: 7, ended: true, exitCode: 0 });
    const received: Uint8Array[] = [];
    await openTerminal({ cols: 100, rows: 30 }, (bytes) => received.push(bytes));
    expect(open).toHaveBeenCalledWith({ cols: 100, rows: 30 });
    await vi.waitFor(() => expect($terminal.getValue()).toMatchObject({ status: "ended", exitCode: 0, id: null }));
    expect(output.mock.calls.map(([, after]) => after)).toEqual([0, 2]);
    expect(text(received)).toBe("$ bye\r\n");
  });

  it("connects to the shell still running from before (a reload), at the page's size", async () => {
    vi.spyOn(terminalApiClient, "list").mockResolvedValue({ enabled: true, terminals: [info(OLD)] });
    const open = vi.spyOn(terminalApiClient, "open");
    const resize = vi.spyOn(terminalApiClient, "resize").mockResolvedValue({ ok: true });
    vi.spyOn(terminalApiClient, "output").mockReturnValue(new Promise(() => {}));
    await openTerminal({ cols: 120, rows: 40 }, () => {});
    expect(open).not.toHaveBeenCalled();
    expect($terminal.getValue()).toMatchObject({ status: "open", id: OLD });
    expect(resize).toHaveBeenCalledWith(OLD, { cols: 120, rows: 40 });
  });

  it("sends keys in order, those typed meanwhile in one call", async () => {
    vi.spyOn(terminalApiClient, "list").mockResolvedValue({ enabled: true, terminals: [] });
    vi.spyOn(terminalApiClient, "open").mockResolvedValue({ terminal: info(ID) });
    vi.spyOn(terminalApiClient, "output").mockReturnValue(new Promise(() => {}));
    let release = () => {};
    const input = vi
      .spyOn(terminalApiClient, "input")
      .mockImplementationOnce(() => new Promise((resolve) => (release = () => resolve({ ok: true }))))
      .mockResolvedValue({ ok: true });
    await openTerminal({ cols: 80, rows: 24 }, () => {});
    const sent = sendTerminalInput("l");
    void sendTerminalInput("s");
    void sendTerminalInput("\r");
    await settle();
    release();
    await sent;
    expect(input.mock.calls).toEqual([
      [ID, "l"],
      [ID, "s\r"],
    ]);
  });

  it("closes the shell", async () => {
    vi.spyOn(terminalApiClient, "list").mockResolvedValue({ enabled: true, terminals: [] });
    vi.spyOn(terminalApiClient, "open").mockResolvedValue({ terminal: info(ID) });
    vi.spyOn(terminalApiClient, "output").mockReturnValue(new Promise(() => {}));
    const close = vi.spyOn(terminalApiClient, "close").mockResolvedValue({ ok: true });
    await openTerminal({ cols: 80, rows: 24 }, () => {});
    await closeTerminal();
    expect(close).toHaveBeenCalledWith(ID);
    expect($terminal.getValue()).toMatchObject({ status: "ended", id: null });
  });
});
