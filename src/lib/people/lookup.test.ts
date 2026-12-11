import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { lookUpPerson, lookupArgs, lookupJsonSchema, lookupMessage, parseLookupOutput } from "@/lib/people/lookup";
import { alphaInterestMail, alphaInterestMailto } from "@/lib/people/alpha-mail";
import { signInProfile } from "@/lib/people/profile";

const answer = (output: unknown) => JSON.stringify({ type: "result", subtype: "success", is_error: false, structured_output: output });

/** A fake `claude` that prints `stdout` and exits with `code`, keeping what it was given. */
function fakeSpawn(stdout: string, code = 0) {
  const calls: { args: string[]; stdin: string }[] = [];
  const spawn = ((_bin: string, args: string[]) => {
    const child = new EventEmitter() as EventEmitter & { stdout: PassThrough; stderr: PassThrough; stdin: PassThrough; kill: () => void };
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.stdin = new PassThrough();
    child.kill = () => {};
    let stdin = "";
    child.stdin.on("data", (chunk) => (stdin += String(chunk)));
    child.stdin.on("end", () => {
      calls.push({ args, stdin });
      child.stdout.end(stdout);
      setImmediate(() => child.emit("close", code));
    });
    return child;
  }) as unknown as NonNullable<Parameters<typeof lookUpPerson>[1]["spawn"]>;
  return { spawn, calls };
}

describe("looking up who asks to join (#908)", () => {
  it("gives Claude the web and nothing else", () => {
    const args = lookupArgs();
    expect(args[args.indexOf("--tools") + 1]).toBe("WebSearch,WebFetch");
    expect(args[args.indexOf("--allowedTools") + 1]).toBe("WebSearch,WebFetch");
    expect(args).toContain("--strict-mcp-config");
    expect(args).toContain("--no-session-persistence");
    // the CLI refuses a schema naming draft 2020-12 ("no schema with key or ref")
    expect(JSON.parse(lookupJsonSchema())).not.toHaveProperty("$schema");
    expect(JSON.parse(lookupJsonSchema()).required).toEqual(["summary", "confidence", "links"]);
  });

  it("tells it who asks, as they asked", () => {
    const profile = signInProfile("ana@acme.io", { givenName: "Ana", familyName: "Lee", picture: null, locale: "fr", hostedDomain: "acme.io" }, null);
    const message = lookupMessage({ email: "ana@acme.io", name: "Ana Lee", profile });
    expect(message).toContain("email: ana@acme.io");
    expect(message).toContain("Google Workspace of acme.io");
    expect(message).toContain("language: fr");
    expect(lookupMessage({ email: "x@gmail.com", name: null, profile: null })).toContain("the address is at gmail.com");
  });

  it("reads the answer, dropping links that aren't web pages", () => {
    const parsed = parseLookupOutput(
      answer({
        summary: " Ana Lee is a data scientist at Acme. ",
        confidence: "medium",
        links: [
          { title: "Acme team", url: "https://acme.io/team" },
          { title: "bad", url: "javascript:alert(1)" },
        ],
      }),
    );
    expect(parsed).toEqual({ summary: "Ana Lee is a data scientist at Acme.", confidence: "medium", links: [{ title: "Acme team", url: "https://acme.io/team" }] });
    expect(() => parseLookupOutput("not json")).toThrow(/no JSON/);
    expect(() => parseLookupOutput(JSON.stringify({ type: "result", is_error: true, result: "API Error" }))).toThrow(/API Error/);
  });

  it("runs claude with the message on stdin", async () => {
    const { spawn, calls } = fakeSpawn(answer({ summary: "Nothing reliable found.", confidence: "low", links: [] }));
    const result = await lookUpPerson({ email: "x@gmail.com", name: "X", profile: null }, { bin: "claude", spawn });
    expect(result.confidence).toBe("low");
    expect(calls[0].stdin).toContain("x@gmail.com");
  });

  it("fails with what claude said", async () => {
    const { spawn } = fakeSpawn(JSON.stringify({ type: "result", is_error: true, result: "Not logged in" }), 1);
    await expect(lookUpPerson({ email: "x@gmail.com", name: null, profile: null }, { bin: "claude", spawn })).rejects.toThrow(/Not logged in/);
  });
});

describe("the alpha email (#908)", () => {
  it("asks what they'd like to do during the alpha, by their first name", () => {
    const { subject, body } = alphaInterestMail({ email: "ana@acme.io", firstName: "Ana", from: "Paul" });
    expect(subject).toMatch(/alpha/i);
    expect(body.startsWith("Hi Ana,")).toBe(true);
    expect(body).toContain("ALPHA");
    expect(body.endsWith("Thanks,\nPaul")).toBe(true);
    expect(alphaInterestMail({ email: "x@y.z", firstName: null, from: null }).body.startsWith("Hi,")).toBe(true);
  });

  it("opens the mail client on it", () => {
    const link = alphaInterestMailto({ email: "ana+x@acme.io", firstName: "Ana", from: null });
    expect(link.startsWith("mailto:ana%2Bx@acme.io?subject=Armata%20alpha")).toBe(true);
    expect(decodeURIComponent(link.split("&body=")[1])).toContain("Hi Ana,");
  });
});
