import { createHash } from "node:crypto";
import { createReadStream, existsSync, statSync } from "node:fs";
import { chmod, mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * #945, Armata's simulation kept as armata.game publishes it. armata.game updates its game every few hours at times
 * (2026-12-13/14: three builds in a day), and its engine (loaded live by the page, and by the Node runs) refuses a map
 * made by another build's command line ("replay was recorded by a different simulation build"). armata.game's files
 * carry their MD5 as their ETag, so a HEAD tells whether ours is current; when it isn't, the new one is downloaded
 * beside it and renamed into place (a build's maps are kept apart by `mapsDirFor`: the next map is the new build's).
 */

/** The simulation's file name for this platform, as armata.game publishes it (`npm run armata:fetch -- --sim`). */
export function simFileName(platform: string = process.platform, arch: string = process.arch): string | null {
  const os = ({ darwin: "macos", linux: "linux", win32: "windows" } as Record<string, string>)[platform];
  const cpu = ({ arm64: "arm64", x64: "x64" } as Record<string, string>)[arch];
  if (!os || !cpu || (os === "windows" && cpu !== "x64")) return null;
  return `armata-${os}-${cpu}${os === "windows" ? ".exe" : ""}`;
}

/** how long the check (a HEAD) and the download may take: a map waits on them */
const HEAD_TIMEOUT_MS = 15_000;
const DOWNLOAD_TIMEOUT_MS = 5 * 60_000;

/**
 * A private copy of the build in place, for a process that keeps it (a long run: its engine is loaded once, and the
 * shared binary may be renamed under it by another process following armata.game): in its own folder (0700), removed
 * as the process exits. Its maps are the build's: the caller keeps the folder `mapsDirFor` gave the shared binary.
 */
export async function pinnedCopy(bin: string): Promise<{ copy: string; build: { size: number; mtimeMs: number } }> {
  const { mkdtemp, copyFile } = await import("node:fs/promises");
  const { rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(tmpdir(), "armata-sim-pinned-"));
  process.once("exit", () => rmSync(dir, { recursive: true, force: true }));
  const copy = join(dir, "armata");
  // (the build it copied: the same before and after, else another process renamed a new one in meanwhile: again)
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const before = statSync(bin);
    await copyFile(bin, copy);
    const after = statSync(bin);
    if (before.size === after.size && before.mtimeMs === after.mtimeMs) {
      await chmod(copy, 0o755);
      return { copy, build: { size: before.size, mtimeMs: before.mtimeMs } };
    }
  }
  throw new Error("the simulation kept changing while it was copied");
}

const digests = new Map<string, { size: number; mtimeMs: number; md5: string }>();

/** The binary's MD5 (worked out once per file as it is: its size and time). */
export async function fileMd5(path: string): Promise<string> {
  const { size, mtimeMs } = statSync(path);
  const known = digests.get(path);
  if (known && known.size === size && known.mtimeMs === mtimeMs) return known.md5;
  const hash = createHash("md5");
  await new Promise<void>((resolve, reject) => {
    createReadStream(path)
      .on("data", (chunk) => hash.update(chunk))
      .on("end", () => resolve())
      .on("error", reject);
  });
  const md5 = hash.digest("hex");
  digests.set(path, { size, mtimeMs, md5 });
  return md5;
}

/** An ETag as armata.game gives it ("…", perhaps weak: W/"…"), its MD5 if it reads as one. */
export const md5OfEtag = (etag: string | null): string | null => {
  const value = etag?.replace(/^W\//, "").replace(/"/g, "").trim().toLowerCase() ?? "";
  return /^[0-9a-f]{32}$/.test(value) ? value : null;
};

export interface SimUpdate {
  /** a new build was put in place */
  updated: boolean;
  /** the MD5 of the build in place now (null: unknown) */
  md5: string | null;
  /** why nothing was done, when nothing was */
  skipped?: string;
}

/**
 * Brings `bin` to armata.game's current build: a HEAD for its ETag, and when it differs from ours (or we have none),
 * the new build downloaded and renamed into place. Never throws: a failure leaves the build in place as it was.
 */
export async function updateSimulation(options: { bin: string; site: string; fetch?: typeof fetch }): Promise<SimUpdate> {
  const get = options.fetch ?? fetch;
  const name = simFileName();
  if (!name) return { updated: false, md5: null, skipped: `no simulation is published for ${process.platform}/${process.arch}` };
  const url = `${options.site.replace(/\/+$/, "")}/developer/docs/files/${name}`;
  try {
    const head = await get(url, { method: "HEAD", signal: AbortSignal.timeout(HEAD_TIMEOUT_MS) });
    if (!head.ok) return { updated: false, md5: null, skipped: `${url}: HTTP ${head.status}` };
    const theirs = md5OfEtag(head.headers.get("etag"));
    const ours = existsSync(options.bin) ? await fileMd5(options.bin) : null;
    if (theirs && theirs === ours) return { updated: false, md5: ours };
    if (!theirs && ours) return { updated: false, md5: ours, skipped: "armata.game gave no digest to compare" };
    const response = await get(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    if (!response.ok) return { updated: false, md5: ours, skipped: `${url}: HTTP ${response.status}` };
    const bytes = Buffer.from(await response.arrayBuffer());
    const md5 = createHash("md5").update(bytes).digest("hex");
    if (theirs && md5 !== theirs) return { updated: false, md5: ours, skipped: "the download didn't match its digest" };
    await mkdir(dirname(options.bin), { recursive: true });
    const part = `${options.bin}.part-${process.pid}`;
    await writeFile(part, bytes);
    await chmod(part, 0o755);
    await rename(part, options.bin);
    return { updated: true, md5 };
  } catch (error) {
    return { updated: false, md5: null, skipped: error instanceof Error ? error.message : String(error) };
  }
}
