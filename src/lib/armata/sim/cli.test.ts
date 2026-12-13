import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { sampleBriefing } from "@/lib/armata/fixtures/briefing";
import { ArmataSim, CliBackend, MAPS_IN_MEMORY, MAPS_MADE_AT_ONCE, simPrefix } from "./cli";

/** The command line, faked: a map made is an empty file; a briefing is the sample's. Counts what it's asked. */
class FakeSim extends ArmataSim {
  made = 0;
  read = 0;
  /** maps being made now, and the most at once */
  now = 0;
  most = 0;
  /** each map takes this long to make (ms) */
  slow = 0;
  constructor() {
    super(async () => "");
  }
  override async newBattle(out: string) {
    this.made += 1;
    this.now += 1;
    this.most = Math.max(this.most, this.now);
    if (this.slow) await new Promise((resolve) => setTimeout(resolve, this.slow));
    this.now -= 1;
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

describe("the command line's maps made at once", () => {
  it("are at most MAPS_MADE_AT_ONCE: the others wait their turn, and all come", async () => {
    dir = mkdtempSync(join(tmpdir(), "armata-maps-"));
    const sim = new FakeSim();
    sim.slow = 20;
    const backend = new CliBackend(sim, { mapsDir: join(dir, "maps"), workDir: join(dir, "work") });
    const maps = await Promise.all(Array.from({ length: 7 }, (_, index) => backend.prepare({ map: { seed: String(index + 1) } })));
    expect(maps).toHaveLength(7);
    expect(sim.made).toBe(7);
    expect(sim.most).toBe(MAPS_MADE_AT_ONCE);
  });
});


describe("the program's commands (#945: armata.game's build of 2026-12-13 put them under `sim`)", () => {
  it("are under sim in a build whose help lists it, at the top before", () => {
    expect(simPrefix("armata\n\n  sim       run the deterministic battle simulation\n  render    render a request\n")).toEqual(["sim"]);
    expect(simPrefix("armata: the Armata battle simulation, a tick at a time.\n\n  armata new [--settings <json>]\n  armata tick <state>\n")).toEqual([]);
    expect(simPrefix("")).toEqual([]);
  });
});
