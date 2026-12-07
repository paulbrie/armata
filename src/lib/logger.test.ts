import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { buildLogger } from "@/lib/logger";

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

describe("logger redaction", () => {
  it("redacts secrets at the top level and nested", () => {
    const { logger, lines } = capture();
    logger.info(
      {
        password: "hunter2",
        user: { email: "a@b.co", passwordHash: "$2b$…", token: "t" },
        req: { headers: { authorization: "Bearer abc", cookie: "armata_session=x", accept: "*/*" } },
        JWT_SECRET: "s",
      },
      "hello",
    );
    const [line] = lines;
    expect(line.password).toBe("[REDACTED]");
    expect(line.JWT_SECRET).toBe("[REDACTED]");
    expect(line.user).toEqual({ email: "a@b.co", passwordHash: "[REDACTED]", token: "[REDACTED]" });
    expect(line.req).toEqual({ headers: { authorization: "[REDACTED]", cookie: "[REDACTED]", accept: "*/*" } });
    expect(line.msg).toBe("hello");
  });

  it("writes the level as a word", () => {
    const { logger, lines } = capture();
    logger.warn("careful");
    expect(lines[0]?.level).toBe("warn");
  });
});
