import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { mapsDirFor } from "./cli";
import { md5OfEtag, pinnedCopy, simFileName, updateSimulation } from "./updater";

const md5 = (bytes: Buffer | string) => createHash("md5").update(bytes).digest("hex");

/** armata.game as the updater sees it: a HEAD with the file's MD5 as its ETag, a GET with the file */
function site(file: Buffer, etag: string | null = `"${md5(file)}"`) {
  const asked: string[] = [];
  const fakeFetch = (async (url: string, init?: RequestInit) => {
    asked.push(`${init?.method ?? "GET"} ${url}`);
    return new Response(init?.method === "HEAD" ? null : new Uint8Array(file), { headers: etag ? { etag } : {} });
  }) as unknown as typeof fetch;
  return { fakeFetch, asked };
}

describe("Armata's simulation kept as armata.game publishes it (#945)", () => {
  it("names this platform's build as armata.game does", () => {
    expect(simFileName("linux", "x64")).toBe("armata-linux-x64");
    expect(simFileName("darwin", "arm64")).toBe("armata-macos-arm64");
    expect(simFileName("win32", "x64")).toBe("armata-windows-x64.exe");
    expect(simFileName("win32", "arm64")).toBeNull();
    expect(md5OfEtag('W/"060F9C87024F5F140B71329ED4D06D63"')).toBe("060f9c87024f5f140b71329ed4d06d63");
    expect(md5OfEtag('"abc"')).toBeNull();
  });

  it.runIf(simFileName() !== null)("downloads a new build when armata.game's differs, and nothing when it's the same", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sim-update-"));
    const bin = join(dir, "armata");
    writeFileSync(bin, "the old build");
    const fresh = Buffer.from("the new build");
    const { fakeFetch, asked } = site(fresh);
    const update = await updateSimulation({ bin, site: "https://armata.test/", fetch: fakeFetch });
    expect(update).toEqual({ updated: true, md5: md5(fresh) });
    expect(readFileSync(bin, "utf8")).toBe("the new build");
    expect(statSync(bin).mode & 0o111).not.toBe(0);
    // the same again: a HEAD, no download
    asked.length = 0;
    await expect(updateSimulation({ bin, site: "https://armata.test", fetch: fakeFetch })).resolves.toEqual({ updated: false, md5: md5(fresh) });
    expect(asked).toEqual([`HEAD https://armata.test/developer/docs/files/${simFileName()}`]);
  });

  it("gives a process that keeps its build a private copy of it, its maps those of the same build", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sim-update-"));
    const bin = join(dir, "armata");
    writeFileSync(bin, "a build");
    const copy = await pinnedCopy(bin);
    expect(copy).not.toBe(bin);
    expect(readFileSync(copy, "utf8")).toBe("a build");
    expect(mapsDirFor(dir, copy)).toBe(mapsDirFor(dir, bin));
    // the shared one renamed over later: the copy stays as it was
    writeFileSync(bin, "the next build");
    expect(readFileSync(copy, "utf8")).toBe("a build");
  });

  it.runIf(simFileName() !== null)("keeps the build in place when armata.game can't be reached, or what came isn't what it said", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sim-update-"));
    const bin = join(dir, "armata");
    writeFileSync(bin, "the old build");
    const down = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    await expect(updateSimulation({ bin, site: "https://armata.test", fetch: down })).resolves.toMatchObject({ updated: false, skipped: "offline" });
    const { fakeFetch } = site(Buffer.from("a torn download"), `"${md5("the whole new build")}"`);
    await expect(updateSimulation({ bin, site: "https://armata.test", fetch: fakeFetch })).resolves.toMatchObject({ updated: false, skipped: "the download didn't match its digest" });
    expect(readFileSync(bin, "utf8")).toBe("the old build");
  });
});
