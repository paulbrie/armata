import "server-only";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { stripTypeScriptTypes } from "node:module";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { NotFoundError } from "@/lib/errors";
import { DECODER_FILES } from "@/lib/armata/decoder";
import { projectPath } from "@/services/server/labMapsService";

/**
 * #945, the browser's decoder kept as armata.game publishes it (the owner: "a solution where production auto-updates").
 * The pages' battle workers load armata.game's engine live, and decoded its publications with the decoder bundled at
 * the deploy: a decoder change of theirs broke the pages until the next deploy. The server now keeps armata.game's
 * current decoder (asked at most every DECODER_CHECK_MS: the ETags, else the files), its TypeScript views turned to
 * JavaScript (Node's own type stripping), each version at its own address (`/api/public/decoder/<digest>/<file>`), the
 * last few kept for workers still loading; the workers load it from there, the bundled one their fallback. armata.game
 * unreachable: the deploy's own copy (vendor/armata-client).
 */

export const DECODER_CHECK_MS = 5 * 60 * 1000;
/** the versions kept (a worker started on one still loads its files after the next is in) */
const KEPT_VERSIONS = 3;

/** the files a worker loads (`.d.ts` isn't one) */
const SERVED = DECODER_FILES.filter((name) => !name.endsWith(".d.ts"));

export interface DecoderFile {
  body: Buffer;
  contentType: string;
}

interface Version {
  digest: string;
  files: Map<string, DecoderFile>;
}

const versions: Version[] = [];
let checkedAt = -Infinity;
let checking: Promise<void> | null = null;
let etags: string | null = null;

/** A file as a browser module worker loads it: the TypeScript views as JavaScript (relative imports kept as they are). */
export function servedFile(name: string, bytes: Buffer): DecoderFile {
  if (name.endsWith(".wasm")) return { body: bytes, contentType: "application/wasm" };
  const text = bytes.toString("utf8");
  const js = name.endsWith(".ts") ? stripTypeScriptTypes(text, { mode: "transform" }) : text;
  return { body: Buffer.from(js, "utf8"), contentType: "text/javascript; charset=utf-8" };
}

function versionOf(files: Record<string, Buffer>): Version {
  const hash = createHash("sha256");
  for (const name of SERVED) hash.update(name).update(files[name]!);
  const digest = hash.digest("hex").slice(0, 16);
  return { digest, files: new Map(SERVED.map((name) => [name, servedFile(name, files[name]!)])) };
}

function keep(version: Version): void {
  if (versions[0]?.digest === version.digest) return;
  versions.unshift(version);
  versions.splice(KEPT_VERSIONS);
}

async function look(fetcher: typeof fetch): Promise<void> {
  checkedAt = Date.now();
  const site = env.ARMATA_SITE_URL.replace(/\/+$/, "");
  try {
    // the files' ETags first: nothing downloaded while they're the same
    const heads = await Promise.all(SERVED.map((name) => fetcher(`${site}/developer/docs/files/${name}`, { method: "HEAD", signal: AbortSignal.timeout(15_000) })));
    const tags = heads.map((head) => (head.ok ? head.headers.get("etag") : null));
    const known = tags.every(Boolean) ? tags.join(",") : null;
    if (known && known === etags && versions.length) return;
    const files: Record<string, Buffer> = {};
    for (const name of SERVED) {
      const response = await fetcher(`${site}/developer/docs/files/${name}`, { signal: AbortSignal.timeout(60_000) });
      if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
      files[name] = Buffer.from(await response.arrayBuffer());
    }
    const version = versionOf(files);
    if (versions[0]?.digest !== version.digest) logger.info({ digest: version.digest }, "the browser's decoder: armata.game's current one");
    keep(version);
    etags = known;
  } catch (error) {
    logger.warn({ err: error instanceof Error ? error.message : String(error) }, "armata.game's decoder couldn't be had: the one kept stays");
    if (!versions.length) {
      // the deploy's own copy, until armata.game answers
      try {
        const dir = projectPath("vendor/armata-client");
        const files: Record<string, Buffer> = {};
        for (const name of SERVED) files[name] = await readFile(join(dir, name));
        keep(versionOf(files));
      } catch {
        // none: the workers keep their bundled one
      }
    }
  }
}

/** The current version's digest (null: none to give: the workers keep their bundled decoder). */
export async function currentDecoder(fetcher: typeof fetch = fetch, now = Date.now()): Promise<string | null> {
  if (now - checkedAt >= DECODER_CHECK_MS) {
    checking ??= look(fetcher).finally(() => (checking = null));
  }
  if (!versions.length) await checking;
  return versions[0]?.digest ?? null;
}

/** One of a kept version's files. */
export function decoderFile(digest: string, name: string): DecoderFile {
  const file = versions.find((version) => version.digest === digest)?.files.get(name);
  if (!file) throw new NotFoundError("No such decoder file");
  return file;
}

/** Tests: forget what was kept. */
export function resetDecoderFiles(): void {
  versions.length = 0;
  checkedAt = -Infinity;
  checking = null;
  etags = null;
}
