import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { sampleBriefing } from "@/lib/armata/fixtures/briefing";
import { ArmataSim, CliBackend, MAPS_IN_MEMORY } from "./cli";

/** The command line, faked: a map made is an empty file; a briefing is the sample's. Counts what it's asked. */
class FakeSim extends ArmataSim {
  made = 0;
  read = 0;
  constructor() {
    super(async () => "");
  }
  override async newBattle(out: string) {
    this.made += 1;
    writeFileSync(out, "{}");
    return {} as Awaited<ReturnType<ArmataSim["newBattle"]>>;
  }
  override async briefing() {
    this.read += 1;
    return sampleBriefing;
  }
}

let dir: string | null = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

describe("the command line's maps", () => {
  it("are made once, kept in memory up to MAPS_IN_MEMORY (the least recently used go), and read again from their file", async () => {
    dir = mkdtempSync(join(tmpdir(), "armata-maps-"));
    const sim = new FakeSim();
    const backend = new CliBackend(sim, { mapsDir: join(dir, "maps"), workDir: join(dir, "work") });
    const seeds = Array.from({ length: MAPS_IN_MEMORY + 6 }, (_, index) => String(index + 1));
    for (const seed of seeds) await backend.prepare({ map: { seed } });
    expect(sim.made).toBe(seeds.length);
    expect(sim.read).toBe(seeds.length);
    // the latest is still in memory: nothing asked of the command line
    await backend.prepare({ map: { seed: seeds.at(-1)! } });
    expect(sim.read).toBe(seeds.length);
    // the first went: read again from its file, not made again
    await backend.prepare({ map: { seed: "1" } });
    expect(sim.made).toBe(seeds.length);
    expect(sim.read).toBe(seeds.length + 1);
    // a size of its own is a map of its own
    await backend.prepare({ map: { seed: "1", size: "large" } });
    expect(sim.made).toBe(seeds.length + 1);
  });
});
