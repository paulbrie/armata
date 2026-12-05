import { beforeEach, describe, expect, it } from "vitest";
import { $console, initialConsoleState } from "@/store/subjects";
import {
  handleApiCallFinished,
  handleApiCallSelected,
  handleApiCallStarted,
  handleConsoleCleared,
  handleConsoleFilterChanged,
  handleConsoleToggled,
  MAX_CONSOLE_ENTRIES,
} from "@/store/handlers/console";
import type { ApiCallFinished, ApiCallStarted } from "@/services/client/api-call-events";

const started = (id: string, url = "/api/auth/me"): ApiCallStarted => ({
  type: "start",
  id,
  method: "GET",
  url,
  startedAt: 1_796_000_000_000,
  requestBody: null,
});

const finished = (id: string, patch: Partial<ApiCallFinished> = {}): ApiCallFinished => ({
  type: "end",
  id,
  status: 200,
  ok: true,
  durationMs: 12,
  responseBody: '{\n  "ok": true\n}',
  error: null,
  ...patch,
});

describe("console handlers", () => {
  beforeEach(() => $console.next(initialConsoleState()));

  it("records a call as pending, then completes it with a new array reference", () => {
    handleApiCallStarted(started("c1"));
    expect($console.getValue().entries).toEqual([
      expect.objectContaining({ id: "c1", state: "pending", status: null, durationMs: null }),
    ]);
    const before = $console.getValue().entries;
    handleApiCallFinished(finished("c1"));
    expect($console.getValue().entries).not.toBe(before);
    expect($console.getValue().entries[0]).toMatchObject({ state: "ok", status: 200, durationMs: 12, responseBody: '{\n  "ok": true\n}' });
  });

  it("records failures with their code and message", () => {
    handleApiCallStarted(started("c1"));
    handleApiCallFinished(finished("c1", { ok: false, status: 0, error: { code: "network_error", message: "offline" } }));
    expect($console.getValue().entries[0]).toMatchObject({ state: "error", status: 0, errorCode: "network_error", errorMessage: "offline" });
  });

  it("ignores the end of a call cleared while in flight", () => {
    handleApiCallStarted(started("c1"));
    handleConsoleCleared();
    handleApiCallFinished(finished("c1"));
    expect($console.getValue().entries).toEqual([]);
  });

  it(`keeps the latest ${MAX_CONSOLE_ENTRIES} calls, dropping a selection that falls out`, () => {
    handleApiCallStarted(started("c0"));
    handleApiCallSelected("c0");
    for (let i = 1; i <= MAX_CONSOLE_ENTRIES; i++) handleApiCallStarted(started(`c${i}`));
    const { entries, selectedId } = $console.getValue();
    expect(entries).toHaveLength(MAX_CONSOLE_ENTRIES);
    expect(entries[0].id).toBe("c1");
    expect(selectedId).toBeNull();
  });

  it("keeps the bar's summary as calls start, end and drop out (the bar never reads the list)", () => {
    handleApiCallStarted(started("c1"));
    handleApiCallStarted(started("c2"));
    expect($console.getValue().summary).toMatchObject({ count: 2, pending: 2, errors: 0, last: { id: "c2", state: "pending" } });
    handleApiCallFinished(finished("c2", { ok: false, status: 500 }));
    handleApiCallFinished(finished("c1"));
    expect($console.getValue().summary).toMatchObject({ count: 2, pending: 0, errors: 1, last: { id: "c2", state: "error", status: 500 } });

    // the error and a pending call fall out of the 200 kept: the counts follow
    handleApiCallStarted(started("c3"));
    for (let i = 4; i <= MAX_CONSOLE_ENTRIES + 2; i++) handleApiCallStarted(started(`c${i}`));
    const { entries, summary } = $console.getValue();
    expect(entries[0]!.id).toBe("c3");
    expect(summary).toMatchObject({ count: MAX_CONSOLE_ENTRIES, errors: 0, pending: MAX_CONSOLE_ENTRIES, last: { id: `c${MAX_CONSOLE_ENTRIES + 2}` } });

    handleConsoleCleared();
    expect($console.getValue().summary).toEqual({ count: 0, errors: 0, pending: 0, last: null });
  });

  it("opens, filters, selects and clears", () => {
    handleConsoleToggled(true);
    handleConsoleFilterChanged("POST");
    handleApiCallStarted(started("c1"));
    handleApiCallSelected("c1");
    expect($console.getValue()).toMatchObject({ open: true, filter: "POST", selectedId: "c1" });
    handleConsoleCleared();
    expect($console.getValue()).toMatchObject({ open: true, filter: "POST", selectedId: null, entries: [] });
  });
});
