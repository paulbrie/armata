import { describe, expect, it } from "vitest";
import { formatLogData, MAX_VALUE_CHARS } from "@/lib/agent-logs/format";

describe("formatLogData (#448)", () => {
  it("shows strings bare and the rest as JSON, cut short", () => {
    expect(formatLogData({ room: "R1", tick: 40, error: null, scores: { us: 3, them: 1 }, gone: undefined, long: "z".repeat(300) })).toEqual([
      { key: "room", value: "R1" },
      { key: "tick", value: "40" },
      { key: "error", value: "null" },
      { key: "scores", value: '{"us":3,"them":1}' },
      { key: "long", value: `${"z".repeat(MAX_VALUE_CHARS)}…` },
    ]);
  });
});
