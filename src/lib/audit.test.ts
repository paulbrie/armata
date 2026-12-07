import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { withAuditLog } from "@/lib/audit";
import { buildLogger } from "@/lib/logger";
import { ConflictError } from "@/lib/errors";

function capture() {
  const lines: Record<string, unknown>[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      lines.push(JSON.parse(chunk.toString()) as Record<string, unknown>);
      done();
    },
  });
  return { logger: buildLogger({ level: "info" }, stream), lines };
}

describe("withAuditLog", () => {
  it("logs a success line with the described fields, never the raw arguments", async () => {
    const { logger, lines } = capture();
    const create = withAuditLog("thing.create", async (name: string, password: string) => `${name}:${password.length}`, {
      logger,
      describe: ([name], result) => ({ name, result }),
    });
    await expect(create("box", "secret")).resolves.toBe("box:6");
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ audit: true, action: "thing.create", outcome: "success", name: "box", result: "box:6" });
    expect(JSON.stringify(lines[0])).not.toContain("secret");
  });

  it("logs a failure with the error code and rethrows the same error", async () => {
    const { logger, lines } = capture();
    const error = new ConflictError();
    const fail = withAuditLog("thing.create", async () => {
      throw error;
    }, { logger });
    await expect(fail()).rejects.toBe(error);
    expect(lines[0]).toMatchObject({ outcome: "failure", errorCode: "conflict", level: "warn" });
  });
});
